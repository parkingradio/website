#!/bin/bash
#
# Tests the guarantees of handover.sh that matter, against a stub AWS CLI and with no AWS access. The bash that
# runs it (3.2 or later) also runs handover.sh: `bash deployment/scripts/handover.test.sh`.
#
# Each scenario runs handover.sh, then checks the AWS calls it made, which the stub logs one per line, e.g.
# `name <id>` for a Name lookup, `ssm <id> stop` for `docker compose stop` sent through SSM, `terminate <id>`.
# A failing scenario prints them, with the script's output.
#
# NEW is the new instance, the old instances (STUB_OLD) are named parking-radio-test, and STUB_HOLDER holds
# the Elastic IP. The listing also has PROD, another environment's instance, which must be ignored. SSM commands
# succeed, but STUB_FAIL ("<id> <command>"). The new instance's start command really runs, against a stub
# `docker` and `curl` whose app restarts once more each time it's checked, until it has restarted STUB_RESTARTS
# times and is healthy.

set -u
script=$(cd "$(dirname "$0")" && pwd)/handover.sh
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export NEW=i-11111111 OLD1=i-aaaaaaaa OLD2=i-bbbbbbbb PROD=i-ffffffff SERVER_LOG="the server's log"

mkdir "$tmp/bin"
cat > "$tmp/bin/aws" << 'EOF'
#!/usr/bin/env bash
set -u
log() { echo "$*" >> "$STUB_STATE/calls"; }
name_of() { # STUB_RENAMED gets another name once the new stack was started.
  if [[ $1 == "$PROD" ]] || { [[ $1 == "$STUB_RENAMED" ]] && grep -qx "ssm $NEW up" "$STUB_STATE/calls"; }; then
    echo parking-radio-production
  else
    echo parking-radio-test
  fi
}
call="$1 $2" ids= command_id= query= parameters=
while (($#)); do
  case $1 in
    --instance-ids) ids=$2 ;;
    --command-id) command_id=$2 ;;
    --query) query=$2 ;;
    --parameters) parameters=$2 ;;
  esac
  shift
done
case $call in
  "ec2 describe-instances")
    if [[ -n $ids ]]; then
      log "name $ids"
      name_of "$ids"
    else
      log "list"
      for id in $NEW $STUB_OLD $PROD; do printf '%s\t%s\n' "$id" "$(name_of "$id")"; done
    fi ;;
  "ec2 describe-addresses") log "holder"; echo "${STUB_HOLDER:-None}" ;;
  "ssm describe-instance-information") echo Online ;;
  "ssm send-command")
    text=$(printf '%s' "$parameters" | sed 's/.*"echo \([^ ]*\) | base64.*/\1/' | base64 -d)
    case $text in
      *"compose stop"*) what=stop ;;
      *"compose start"*) what=start ;;
      *"compose up -d"*) what=up ;;
      *"compose logs"*) what=logs ;;
      *cloud-init*) what=prepare ;;
    esac
    log "ssm $ids $what"
    id=$(wc -l < "$STUB_STATE/calls" | tr -d ' ')
    status=Success output=
    if [[ "$ids $what" == "$STUB_FAIL" ]]; then
      status=Failed
    elif [[ $what == up ]]; then
      output=$(bash -c 'cd() { :; }; eval "$1"' _ "$text" 2>&1) || status=Failed
    elif [[ $what == logs ]]; then
      output=$SERVER_LOG
    fi
    echo "$status" > "$STUB_STATE/$id.status"
    printf '%s\n' "$output" > "$STUB_STATE/$id.output"
    echo "$id" ;;
  "ssm get-command-invocation")
    if [[ $query == Status ]]; then cat "$STUB_STATE/$command_id.status"; else cat "$STUB_STATE/$command_id.output"; fi ;;
  "ec2 terminate-instances") log "terminate $ids" ;;
  "ec2 wait") log "wait-terminated $ids $STUB_WAIT"; [[ $STUB_WAIT == ok ]] ;;
  *) log "unexpected: $call"; exit 1 ;;
esac
EOF
cat > "$tmp/bin/docker" << 'EOF'
#!/usr/bin/env bash
restarts=$(cat "$STUB_STATE/restarts" 2> /dev/null || echo 0)
case "$*" in
  "compose up -d") ;;
  "compose ps -aq app") echo app-container ;;
  "inspect -f {{.RestartCount}} app-container")
    ((restarts < STUB_RESTARTS)) && restarts=$((restarts + 1))
    echo "$restarts" | tee "$STUB_STATE/restarts" ;;
  *) exit 1 ;;
esac
EOF
cat > "$tmp/bin/curl" << 'EOF'
#!/usr/bin/env bash
(($(cat "$STUB_STATE/restarts" 2> /dev/null || echo 0) == STUB_RESTARTS)) && echo '{"ok":true}'
EOF
printf '#!/bin/sh\n' > "$tmp/bin/sleep"
chmod +x "$tmp/bin/"*

failures=0

# Starts a scenario: runs handover.sh, with the given variables set on top of the defaults.
scenario() {
  scenario=$1 failures_before=$failures
  shift
  state=$(mktemp -d "$tmp/state.XXXXXX")
  touch "$state/calls"
  export INSTANCE_ID=$NEW STACK_NAME=parking-radio-test DOMAIN=test.parking.example REGION=us-east-1 \
    ADDRESS_ID=eipalloc-0123456789abcdef0 STUB_STATE=$state STUB_OLD=$OLD1 STUB_HOLDER=$OLD1 STUB_FAIL='' \
    STUB_WAIT=ok STUB_RESTARTS=0 STUB_RENAMED=''
  local assignment
  for assignment in "$@"; do export "${assignment?}"; done
  PATH="$tmp/bin:$PATH" "$BASH" "$script" > "$state/out" 2>&1
  rc=$?
}

fail() {
  echo "FAIL [$scenario] $*"
  failures=$((failures + 1))
}
expect() { # <what> <command...>
  local what=$1
  shift
  "$@" || fail "$what"
}
called() { grep -qx -- "$1" "$state/calls"; }
not_called() { ! called "$1"; }
in_order() { # <first call> <second call>
  local first second
  first=$(grep -nxm1 -- "$1" "$state/calls" | cut -d: -f1) second=$(grep -nxm1 -- "$2" "$state/calls" | cut -d: -f1)
  [[ -n $first && -n $second ]] && ((first < second))
}
succeeds() { ((rc == 0)); }
fails() { ((rc != 0)); }
says() { grep -qF -- "$1" "$state/out"; }
doesnt_say() { ! says "$1"; }

# The guarantees checked after every scenario.
invariants() {
  local line previous='' instance
  while read -r line; do
    case $line in
      "terminate "*)
        [[ $line == "terminate $NEW" && $previous == "name $NEW" ]] ||
          fail "terminated something other than INSTANCE_ID, or without checking its Name first: $line" ;;
      "ssm "*" stop" | "ssm "*" start")
        instance=${line#ssm } instance=${instance% *}
        [[ " $STUB_OLD " == *" $instance "* ]] || fail "touched the stack of an instance that isn't old: $line" ;;
    esac
    previous=$line
  done < "$state/calls"
  if called "ssm $STUB_HOLDER stop"; then
    expect "the holder is stopped last" [ "$(grep -x 'ssm .* stop' "$state/calls" | tail -n 1)" = "ssm $STUB_HOLDER stop" ]
  fi
  if grep -qx 'ssm .* start' "$state/calls"; then
    expect "only the holder is started again, once" [ "$(grep -x 'ssm .* start' "$state/calls")" = "ssm $STUB_HOLDER start" ]
    expect "a start only once the new instance is terminated" in_order "wait-terminated $NEW ok" "ssm $STUB_HOLDER start"
  fi
  for instance in $STUB_OLD; do
    called "ssm $NEW up" && expect "every old stack is stopped before the new one starts" in_order "ssm $instance stop" "ssm $NEW up"
  done
  expect "the server's log isn't printed" doesnt_say "$SERVER_LOG"
  if ((failures > failures_before)); then
    echo "  AWS calls:" && sed 's/^/    /' "$state/calls"
    echo "  Output:" && sed 's/^/    /' "$state/out"
  else
    echo "ok   $scenario"
  fi
}

# Under a broken validation, the stub runs the start command here: the injected commands must be harmless.
for bad in INSTANCE_ID= 'INSTANCE_ID=i-*' "INSTANCE_ID=$NEW $PROD" 'STACK_NAME=parking-radio-*' \
  'STACK_NAME=parking-radio-test production' 'DOMAIN=a.example;id' 'REGION=us-east-1 --x' 'ADDRESS_ID=eipalloc-*'; do
  scenario "refuses $bad" "$bad"
  expect "exits 1" [ "$rc" = 1 ]
  expect "makes no AWS call" [ ! -s "$state/calls" ]
  invariants
done

scenario "hands over from two old instances, the holder listed first" STUB_OLD="$OLD1 $OLD2"
expect "succeeds" succeeds
expect "waits for user_data before stopping anything" in_order "ssm $NEW prepare" "ssm $OLD2 stop"
expect "stops both" called "ssm $OLD1 stop"
expect "names a one-line command" says "On $OLD1: stopping the stack"
expect "terminates nothing" not_called "terminate $NEW"
invariants

scenario "hands over in a new environment" STUB_OLD= STUB_HOLDER=
expect "succeeds" succeeds
expect "starts the new stack" called "ssm $NEW up"
expect "names the user_data wait" says "On $NEW: waiting for user_data"
expect "names the /healthz wait" says "On $NEW: starting the stack and waiting for /healthz"
expect "doesn't print the user_data wait's script" doesnt_say "user_data failed"
expect "doesn't print the /healthz wait's script" doesnt_say "No healthy /healthz"
invariants

scenario "hands over once the new app recovered from 2 restarts" STUB_RESTARTS=2
expect "succeeds" succeeds
invariants

scenario "another old instance's stop fails: the site stays on the holder" STUB_OLD="$OLD1 $OLD2" STUB_FAIL="$OLD2 stop"
expect "fails" fails
expect "never stops the holder" not_called "ssm $OLD1 stop"
expect "never starts the new stack" not_called "ssm $NEW up"
expect "terminates the new instance" called "terminate $NEW"
expect "starts nothing again" not_called "ssm $OLD1 start"
invariants

scenario "the holder's stop fails: rolls back" STUB_OLD="$OLD2 $OLD1" STUB_FAIL="$OLD1 stop"
expect "fails" fails
expect "never starts the new stack" not_called "ssm $NEW up"
expect "starts the holder again" called "ssm $OLD1 start"
invariants

scenario "the new app keeps crashing: rolls back to the holder only" STUB_OLD="$OLD1 $OLD2" STUB_RESTARTS=99
expect "fails" fails
expect "says why" says "The app restarted 3 times"
expect "captures the log before terminating" in_order "ssm $NEW logs" "terminate $NEW"
expect "prints how to fetch the log" says "aws ssm get-command-invocation --region us-east-1 --command-id"
expect "starts the holder again" called "ssm $OLD1 start"
invariants

scenario "the termination wait fails: starts nothing" STUB_FAIL="$NEW up" STUB_WAIT=failed
expect "fails" fails
expect "starts nothing" not_called "ssm $OLD1 start"
invariants

scenario "the new instance was renamed: terminates nothing" STUB_FAIL="$NEW up" STUB_RENAMED=$NEW
expect "fails" fails
expect "terminates nothing" not_called "terminate $NEW"
expect "starts nothing" not_called "ssm $OLD1 start"
invariants

scenario "the holder was renamed: starts nothing" STUB_FAIL="$NEW up" STUB_RENAMED=$OLD1
expect "fails" fails
expect "terminates the new instance" called "wait-terminated $NEW ok"
expect "starts nothing" not_called "ssm $OLD1 start"
invariants

scenario "the Elastic IP is on another environment's instance: starts nothing" STUB_FAIL="$NEW up" STUB_HOLDER=$PROD
expect "fails" fails
expect "starts nothing" not_called 'ssm .* start'
invariants

echo "$failures failure(s), with bash $BASH_VERSION"
((failures == 0))
