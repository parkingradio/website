#!/bin/bash
#
# Hands the site over from an environment's old instance to its new one, as part of `terraform apply`
# (see terraform_data.handover in deployment/main/ec2.tf, and "How a deploy hands over" in
# docs/deployment.md). Through SSM, it:
#
# 1. waits for the new instance to be prepared by its user_data;
# 2. stops the Docker Compose stack on the environment's old instances, the one holding the Elastic IP last;
# 3. starts the stack on the new instance, and waits for its /healthz.
#
# Any failure before the holder's stack is stopped terminates the new instance: the site is still up. A
# failure after it terminates the new instance, waits for it to be terminated, and only then starts the
# stack again on the holder. Either way, it fails.
#
# test and production share the AWS account, so it only ever terminates INSTANCE_ID, and only stops and
# starts the stack on running instances named exactly STACK_NAME.
#
# It has to run with macOS's bash 3.2 too (e.g. no empty arrays under `set -u`), and needs the AWS CLI v2.
#
# Inputs, from the environment:
# - INSTANCE_ID: the new instance.
# - STACK_NAME: the environment's instances' name, e.g. parking-radio-test.
# - DOMAIN: the domain the site is served at.
# - REGION: the AWS region.
# - ADDRESS_ID: the allocation ID of the environment's Elastic IP.

set -euo pipefail
export AWS_PAGER=""

log() {
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >&2
}

fail() {
  log "error: $*"
  exit 1
}

matches() {
  [[ $1 =~ $2 ]]
}

instance_id_re='^i-[0-9a-f]{8,17}$'
matches "${INSTANCE_ID:-}" "$instance_id_re" || fail "INSTANCE_ID isn't an instance ID: '${INSTANCE_ID:-}'"
matches "${STACK_NAME:-}" '^parking-radio-[a-z0-9][a-z0-9-]*$' || fail "STACK_NAME isn't a stack's name: '${STACK_NAME:-}'"
matches "${DOMAIN:-}" '^[a-z0-9.-]+$' || fail "DOMAIN isn't a domain: '${DOMAIN:-}'"
matches "${REGION:-}" '^[a-z0-9-]+$' || fail "REGION isn't a region: '${REGION:-}'"
matches "${ADDRESS_ID:-}" '^eipalloc-[0-9a-f]+$' || fail "ADDRESS_ID isn't an Elastic IP's allocation ID: '${ADDRESS_ID:-}'"

APP_DIRECTORY=/opt/app
STOP_STACK="cd $APP_DIRECTORY && docker compose stop"
START_STACK="cd $APP_DIRECTORY && docker compose start"

errors=$(mktemp)
trap 'rm -f "$errors"' EXIT

# Whether an instance is named exactly STACK_NAME.
named_stack() {
  local name
  name=$(aws ec2 describe-instances --region "$REGION" --instance-ids "$1" --output text \
    --query "Reservations[0].Instances[0].Tags[?Key=='Name'] | [0].Value") || return 1
  if [[ $name != "$STACK_NAME" ]]; then
    log "$1 is named '$name', not '$STACK_NAME'"
    return 1
  fi
}

# Runs a shell command on an instance, logged as its description rather than the whole command, and prints its
# output, unless --quiet is given. Sets ssm_command_id.
#
# It's called as `run_ssm ... || ...`, where `set -e` doesn't apply: every failure returns explicitly.
ssm_command_id=
run_ssm() {
  local quiet=false
  if [[ $1 == --quiet ]]; then
    quiet=true
    shift
  fi
  local instance=$1 timeout=$2 description=$3 command=$4

  # Encoded, so that the command needs no quoting in JSON.
  local encoded parameters
  encoded=$(printf '%s\n' "$command" | base64 | tr -d '\n') || return 1
  parameters="{\"commands\":[\"echo $encoded | base64 -d | bash 2>&1\"],\"executionTimeout\":[\"$timeout\"]}"

  log "On $instance: $description"
  ssm_command_id=$(aws ssm send-command --region "$REGION" --instance-ids "$instance" \
    --document-name AWS-RunShellScript --comment "deployment/scripts/handover.sh" \
    --timeout-seconds 30 --parameters "$parameters" --output text --query Command.CommandId) || return 1
  log "Sent as SSM command $ssm_command_id"

  # SSM has its own timeouts (30 s to deliver the command, then its execution timeout), but its
  # status isn't trusted to ever end.
  local deadline=$((SECONDS + 30 + timeout + 30)) status
  while :; do
    sleep 0.5
    if ! status=$(aws ssm get-command-invocation --region "$REGION" --command-id "$ssm_command_id" \
      --instance-id "$instance" --output text --query Status 2> "$errors"); then
      # SSM may not know the invocation yet, right after the command was sent.
      if ! grep -q InvocationDoesNotExist "$errors"; then
        cat "$errors" >&2
        return 1
      fi
    else
      case $status in
        Pending | InProgress | Delayed | Cancelling) ;;
        *) break ;;
      esac
    fi
    if ((SECONDS >= deadline)); then
      log "SSM command $ssm_command_id didn't end in time"
      return 1
    fi
  done

  if ! $quiet; then
    local output
    if output=$(aws ssm get-command-invocation --region "$REGION" --command-id "$ssm_command_id" \
      --instance-id "$instance" --output text --query StandardOutputContent); then
      printf '%s\n' "$output" | sed 's/^/    /' >&2
    fi
  fi
  log "SSM command $ssm_command_id: $status"
  [[ $status == Success ]]
}

# Terminates the new instance, and waits until it's terminated, which Terraform then drops from its state.
terminate_new_instance() {
  named_stack "$INSTANCE_ID" || return 1
  log "Terminating $INSTANCE_ID"
  aws ec2 terminate-instances --region "$REGION" --instance-ids "$INSTANCE_ID" > /dev/null || return 1
  aws ec2 wait instance-terminated --region "$REGION" --instance-ids "$INSTANCE_ID" || return 1
  log "$INSTANCE_ID is terminated"
}

# Before the holder's stack is stopped: the site is still up.
fail_before_handover() {
  log "error: $*"
  terminate_new_instance || log "error: couldn't terminate $INSTANCE_ID, the next deploy tries it again"
  exit 1
}

others=
holder=

# After the holder's stack may have been stopped: the site may be down.
roll_back() {
  log "error: $*"
  log "Rolling back to the instance holding the Elastic IP: ${holder:-none}"

  # SSM keeps the output once the instance is gone. It's not printed here, since it can hold personal
  # data, and deploys' logs are public.
  if run_ssm --quiet "$INSTANCE_ID" 60 "fetching the new server's log" \
    "cd $APP_DIRECTORY && docker compose logs --no-log-prefix --tail 200 app | tail -c 20000"; then
    log "The new server's log is the output of SSM command $ssm_command_id on $INSTANCE_ID:"
    log "  aws ssm get-command-invocation --region $REGION --command-id $ssm_command_id --instance-id $INSTANCE_ID --output text --query StandardOutputContent"
  else
    log "error: couldn't get the new server's log"
  fi

  # The old stack only starts again once the new instance is gone, so that two servers never work on the
  # database at once. It's only the holder's, since another old instance's may not have been running, e.g.
  # on one left prepared by an interrupted deploy.
  if ! terminate_new_instance; then
    log "error: couldn't terminate $INSTANCE_ID, so nothing was started again."
    log "To recover, deploy again, or terminate $INSTANCE_ID, wait until it's terminated, and run"
    log "'$START_STACK' on the instance holding the Elastic IP: ${holder:-none}"
  elif [[ -z $holder ]]; then
    log "No old instance holds the Elastic IP, so nothing is started again"
  elif ! named_stack "$holder"; then
    log "error: so nothing is started again on $holder"
  elif ! run_ssm "$holder" 60 "starting the stack again" "$START_STACK"; then
    log "error: couldn't start the stack again on $holder"
  fi
  exit 1
}

named_stack "$INSTANCE_ID" || exit 1

log "Waiting for $INSTANCE_ID to be reachable through SSM"
deadline=$((SECONDS + 300))
while :; do
  # Errors are retried too, e.g. for an instance that isn't registered yet. The query may print a line per
  # page of results.
  ping=$(aws ssm describe-instance-information --region "$REGION" --output text \
    --filters "Key=InstanceIds,Values=$INSTANCE_ID" --query 'InstanceInformationList[].PingStatus') || ping=
  [[ $ping == *Online* ]] && break
  ((SECONDS < deadline)) || fail_before_handover "$INSTANCE_ID isn't reachable through SSM"
  sleep 5
done

# cloud-init's status isn't checked: user_data creates .prepared last.
run_ssm "$INSTANCE_ID" 600 "waiting for user_data" "cloud-init status --wait > /dev/null
test -e $APP_DIRECTORY/.prepared && exit
echo 'user_data failed:'
tail -n 30 /var/log/cloud-init-output.log
exit 1" || fail_before_handover "$INSTANCE_ID wasn't prepared"

address_instance=$(aws ec2 describe-addresses --region "$REGION" --allocation-ids "$ADDRESS_ID" --output text \
  --query 'Addresses[0].InstanceId') || fail_before_handover "couldn't find the instance holding the Elastic IP"
log "The Elastic IP is on $address_instance"

# EC2 filters match exactly when the value has no wildcard, which STACK_NAME can't have, but the names are
# checked again anyway. The old instance holding the Elastic IP, if any, is the holder: the only one a
# rollback starts again.
running=$(aws ec2 describe-instances --region "$REGION" --output text \
  --filters "Name=tag:Name,Values=$STACK_NAME" Name=instance-state-name,Values=running \
  --query "Reservations[].Instances[].[InstanceId, Tags[?Key=='Name'] | [0].Value]") ||
  fail_before_handover "couldn't list the old instances"
while read -r instance instance_name; do
  if [[ $instance_name == "$STACK_NAME" && $instance != "$INSTANCE_ID" ]] && matches "$instance" "$instance_id_re"; then
    if [[ $instance == "$address_instance" ]]; then
      holder=$instance
    else
      others="$others $instance"
    fi
  fi
done <<< "$running"
old_instances="$others${holder:+ $holder}"
log "Old instances, in stopping order:${old_instances:- none}"

# The whole stack, so that nothing on an old instance works on the database anymore.
for instance in $others; do
  run_ssm "$instance" 60 "stopping the stack" "$STOP_STACK" ||
    fail_before_handover "couldn't stop the stack on $instance." \
      "If SSM can't reach it, e.g. a stray $STACK_NAME instance, terminate it: it blocks every deploy."
done
if [[ -n $holder ]]; then
  run_ssm "$holder" 60 "stopping the stack" "$STOP_STACK" ||
    roll_back "couldn't stop the stack on $holder, which holds the Elastic IP"
fi

# Migrations can take a while, and the site is down anyway until the new server serves. A server that keeps
# exiting, e.g. on a failed migration, fails the same way each time Docker restarts it, while one that failed
# once at startup, e.g. reaching the database from a fresh instance, recovers.
healthz_timeout=300
max_restarts=3
run_ssm "$INSTANCE_ID" $((healthz_timeout + 120)) "starting the stack and waiting for /healthz" \
  "cd $APP_DIRECTORY && docker compose up -d || exit
app=\$(docker compose ps -aq app)
deadline=\$((SECONDS + $healthz_timeout))
until curl -fsk --max-time 5 --resolve $DOMAIN:443:127.0.0.1 https://$DOMAIN/healthz | grep -q '\"ok\":true'; do
  if ((SECONDS >= deadline)); then
    echo 'No healthy /healthz within $healthz_timeout s'
    exit 1
  fi
  if [ -n \"\$app\" ] && [ \"\$(docker inspect -f '{{.RestartCount}}' \$app)\" -ge $max_restarts ]; then
    echo 'The app restarted $max_restarts times without a healthy /healthz'
    exit 1
  fi
  sleep 0.5
done
echo 'Healthy'" || roll_back "the new server didn't become healthy"

log "Handed over to $INSTANCE_ID"
