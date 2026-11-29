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
# it to be terminated, and only then starts the old apps again. Either way, it fails.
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

APP_DIRECTORY=/opt/app

name_of() {
  aws ec2 describe-instances --region "$REGION" --instance-ids "$1" --output text \
    --query "Reservations[0].Instances[0].Tags[?Key=='Name'] | [0].Value"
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

  ssm_command_id=
  log "On $instance: $command"
  ssm_command_id=$(aws ssm send-command --region "$REGION" --instance-ids "$instance" \
    --document-name AWS-RunShellScript --comment "deployment/scripts/handover.sh" \
    --timeout-seconds 30 --parameters "$parameters" --output text --query Command.CommandId) || return 1
  log "Sent as SSM command $ssm_command_id"

  # SSM has its own timeouts (30 s to deliver the command, then its execution timeout), but its
  # status isn't trusted to ever end.
  local deadline=$((SECONDS + 30 + timeout + 30)) status
  while :; do
    sleep 1
    if ! status=$(aws ssm get-command-invocation --region "$REGION" --command-id "$ssm_command_id" \
      --instance-id "$instance" --output text --query Status 2>&1); then
      # SSM may not know the invocation yet, right after the command was sent.
      if [[ $status != *InvocationDoesNotExist* ]]; then
        log "$status"
        return 1
      fi
    elif [[ $status != Pending && $status != InProgress && $status != Delayed && $status != Cancelling ]]; then
      break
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
  local name
  name=$(name_of "$INSTANCE_ID") || return 1
  if [[ $name != "$STACK_NAME" ]]; then
    log "$INSTANCE_ID is named '$name', not '$STACK_NAME'"
    return 1
  fi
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

# After an old app may have been stopped: the site may be down.
roll_back() {
  log "error: $*"
  log "Rolling back to the old instances:${old_instances:- none}"

  # SSM keeps the output once the instance is gone. It's not printed here, since it can hold personal
  # data, and deploys' logs are public.
  if run_ssm --quiet "$INSTANCE_ID" 60 "cd $APP_DIRECTORY && docker compose logs --no-log-prefix --tail 200 app | tail -c 20000"; then
    log "The new server's log is the output of SSM command $ssm_command_id on $INSTANCE_ID:"
    log "  aws ssm get-command-invocation --region $REGION --command-id $ssm_command_id --instance-id $INSTANCE_ID --output text --query StandardOutputContent"
  else
    log "error: couldn't get the new server's log"
  fi

  # The old apps only start again once the new instance is gone, so that two servers never work on the
  # database at once.
  if ! terminate_new_instance; then
    log "error: couldn't terminate $INSTANCE_ID, so the old apps weren't started again."
    log "To recover, deploy again, or terminate $INSTANCE_ID, wait until it's terminated, and run"
    log "'cd $APP_DIRECTORY && docker compose start app' on:${old_instances:- none}"
    exit 1
  fi
  local instance
  for instance in $old_instances; do
    run_ssm "$instance" 60 "cd $APP_DIRECTORY && docker compose start app" ||
      log "error: couldn't start the app again on $instance"
  done
  exit 1
}

name=$(name_of "$INSTANCE_ID")
[[ $name == "$STACK_NAME" ]] || fail "$INSTANCE_ID is named '$name', not '$STACK_NAME'"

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

for instance in $old_instances; do
  run_ssm "$instance" 60 "cd $APP_DIRECTORY && docker compose stop app" ||
    roll_back "couldn't stop the app on $instance. If it's a stray $STACK_NAME instance that SSM can't reach, terminate it: it blocks every deploy."
done

run_ssm "$INSTANCE_ID" 240 "cd $APP_DIRECTORY && docker compose up -d || exit
deadline=\$((SECONDS + 120))
until curl -fsk --max-time 5 --resolve $DOMAIN:443:127.0.0.1 https://$DOMAIN/healthz | grep -q '\"ok\":true'; do
  if ((SECONDS >= deadline)); then
    echo 'No healthy /healthz within 120 s'
    exit 1
  fi
  sleep 1
done
echo 'Healthy'" || roll_back "the new server didn't become healthy"

log "Handed over to $INSTANCE_ID"
