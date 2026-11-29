#!/bin/bash
#
# Hands the site over from an environment's old instance to its new one, as part of `terraform apply`
# (see terraform_data.handover in deployment/main/ec2.tf, and "How a deploy hands over" in
# docs/deployment.md). Through SSM, it:
#
# 1. waits for the new instance to be prepared by its user_data;
# 2. stops the app on the environment's old instances;
# 3. starts the app on the new instance, and waits for its /healthz.
#
# If 1 fails, it terminates the new instance. If 2 or 3 fails, it terminates the new instance, waits for
# it to be terminated, and only then starts the app again on the old instance holding the Elastic IP.
# Either way, it fails.
#
# test and production share the AWS account, so it only ever terminates INSTANCE_ID, and only stops and
# starts the app on running instances named exactly STACK_NAME.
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

# Runs a shell command on an instance, and prints its output, unless --quiet is given. Sets ssm_command_id.
#
# It's called as `run_ssm ... || ...`, where `set -e` doesn't apply: every failure returns explicitly.
ssm_command_id=
run_ssm() {
  local quiet=false
  if [[ $1 == --quiet ]]; then
    quiet=true
    shift
  fi
  local instance=$1 timeout=$2 command=$3

  # Encoded, so that the command needs no quoting in JSON.
  local encoded parameters
  encoded=$(printf '%s\n' "$command" | base64 | tr -d '\n') || return 1
  parameters="{\"commands\":[\"echo $encoded | base64 -d | bash 2>&1\"],\"executionTimeout\":[\"$timeout\"]}"

  log "On $instance: $command"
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

# Before any old app is stopped: the site is still up.
fail_before_handover() {
  log "error: $*"
  terminate_new_instance || log "error: couldn't terminate $INSTANCE_ID, the next deploy tries it again"
  exit 1
}

old_instances=
holder=

# After an old app may have been stopped: the site may be down.
roll_back() {
  log "error: $*"
  log "Rolling back to the instance holding the Elastic IP: ${holder:-none}"

  # SSM keeps the output once the instance is gone. It's not printed here, since it can hold personal
  # data, and deploys' logs are public.
  if run_ssm --quiet "$INSTANCE_ID" 60 "cd $APP_DIRECTORY && docker compose logs --no-log-prefix --tail 200 app | tail -c 20000"; then
    log "The new server's log is the output of SSM command $ssm_command_id on $INSTANCE_ID:"
    log "  aws ssm get-command-invocation --region $REGION --command-id $ssm_command_id --instance-id $INSTANCE_ID --output text --query StandardOutputContent"
  else
    log "error: couldn't get the new server's log"
  fi

  # The old app only starts again once the new instance is gone, so that two servers never work on the
  # database at once. It's only the holder's, since another old instance's app may not have been running,
  # e.g. on one left prepared by an interrupted deploy.
  if ! terminate_new_instance; then
    log "error: couldn't terminate $INSTANCE_ID, so no app was started again."
    log "To recover, deploy again, or terminate $INSTANCE_ID, wait until it's terminated, and run"
    log "'cd $APP_DIRECTORY && docker compose start app' on the instance holding the Elastic IP: ${holder:-none}"
  elif [[ -z $holder ]]; then
    log "No old instance holds the Elastic IP, so no app is started again"
  elif ! named_stack "$holder"; then
    log "error: so the app isn't started again on $holder"
  elif ! run_ssm "$holder" 60 "cd $APP_DIRECTORY && docker compose start app"; then
    log "error: couldn't start the app again on $holder"
  fi
  exit 1
}

named_stack "$INSTANCE_ID" || exit 1

log "Waiting for $INSTANCE_ID to be reachable through SSM"
deadline=$((SECONDS + 300))
while :; do
  ping=$(aws ssm describe-instance-information --region "$REGION" --output text \
    --filters "Key=InstanceIds,Values=$INSTANCE_ID" --query 'InstanceInformationList[0].PingStatus')
  [[ $ping == Online ]] && break
  ((SECONDS < deadline)) || fail_before_handover "$INSTANCE_ID isn't reachable through SSM"
  sleep 5
done

# cloud-init's status isn't checked: user_data creates .prepared last.
run_ssm "$INSTANCE_ID" 600 "cloud-init status --wait > /dev/null
test -e $APP_DIRECTORY/.prepared && exit
echo 'user_data failed:'
tail -n 30 /var/log/cloud-init-output.log
exit 1" || fail_before_handover "$INSTANCE_ID wasn't prepared"

# EC2 filters match exactly when the value has no wildcard, which STACK_NAME can't have, but the names are
# checked again anyway.
running=$(aws ec2 describe-instances --region "$REGION" --output text \
  --filters "Name=tag:Name,Values=$STACK_NAME" Name=instance-state-name,Values=running \
  --query "Reservations[].Instances[].[InstanceId, Tags[?Key=='Name'] | [0].Value]")
while read -r instance instance_name; do
  if [[ $instance_name == "$STACK_NAME" && $instance != "$INSTANCE_ID" ]] && matches "$instance" "$instance_id_re"; then
    old_instances="$old_instances $instance"
  fi
done <<< "$running"
log "Old instances:${old_instances:- none}"

# Where a rollback starts the app again, if it's one of the old instances.
address_instance=$(aws ec2 describe-addresses --region "$REGION" --allocation-ids "$ADDRESS_ID" --output text \
  --query 'Addresses[0].InstanceId')
log "The Elastic IP is on $address_instance"
if [[ " $old_instances " == *" $address_instance "* ]]; then
  holder=$address_instance
fi

for instance in $old_instances; do
  run_ssm "$instance" 60 "cd $APP_DIRECTORY && docker compose stop app" ||
    roll_back "couldn't stop the app on $instance. If it's a stray $STACK_NAME instance that SSM can't reach, terminate it: it blocks every deploy."
done

# Migrations can take a while, and the site is down anyway until the new server serves.
healthz_timeout=300
run_ssm "$INSTANCE_ID" $((healthz_timeout + 120)) "cd $APP_DIRECTORY && docker compose up -d || exit
deadline=\$((SECONDS + $healthz_timeout))
until curl -fsk --max-time 5 --resolve $DOMAIN:443:127.0.0.1 https://$DOMAIN/healthz | grep -q '\"ok\":true'; do
  if ((SECONDS >= deadline)); then
    echo 'No healthy /healthz within $healthz_timeout s'
    exit 1
  fi
  sleep 0.5
done
echo 'Healthy'" || roll_back "the new server didn't become healthy"

log "Handed over to $INSTANCE_ID"
