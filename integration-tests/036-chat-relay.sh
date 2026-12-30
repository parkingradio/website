#!/usr/bin/env bash
#
# Checks the relay, which copies messages between the chat of the YouTube channel's lives and Discord, both ways, against a
# real database, with the stand-ins for YouTube and Discord that .env.example has the server use:
# - the endpoints require a session
# - it's disconnected until it's first connected, which takes the Discord credentials
# - once it's connected, it waits for a live, then copies the messages of its chat, and those of Discord, except those from
#   before, each one once, and never its own copies, nor those of parking.relay
# - once it's disconnected, nothing more is copied, and what was written meanwhile isn't either once it's connected again
# - neither the messages nor their authors are ever logged
# And that the stand-ins' made-up messages are off (see STAND_IN_MESSAGES in stack.sh), which these checks don't expect.
# When it reads YouTube, and what it does when something fails, are tested by the server's own tests
# (server/src/chat/relay.test.ts and relay-loops.test.ts).

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.39
readonly URL="${BASE_URL}/api/admin/chat/relay"
readonly YOUTUBE="${BASE_URL}/api/youtube-stand-in"
readonly POSTED_URL="${BASE_URL}/api/chat-stand-in/messages"
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# set_connected <true|false> -- connect or disconnect the relay.
set_connected() {
    json PUT "$URL" "{\"connected\":$1}"
}

# write_on_youtube <text> -- have a viewer write in the live's chat.
write_on_youtube() {
    request --header 'Content-Type: application/json' --data "{\"author\":\"Relay Viewer\",\"text\":\"$1\"}" "${YOUTUBE}/chat"
    expect_status 200
}

# write_on_discord <text> [<bot>] -- have a member write in the channel, or a bot when <bot> is true.
write_on_discord() {
    request --header 'Content-Type: application/json' --data "{\"author\":\"relay.member\",\"text\":\"$1\",\"bot\":${2:-false}}" "$POSTED_URL"
    expect_status 200
}

# wait_for <url> <text> -- wait, for up to about 20 seconds, for the text to be in what the stand-in at the URL gives, which
# is then the last response.
gives() { request "$1" && [[ "$BODY" == *"$2"* ]]; }
wait_for() {
    wait_until 20 gives "$1" "$2" || fail "timed out waiting for this in $1: $2"
}

# expect_times <count> <text> -- check how many times the text is in the last response's body.
expect_times() {
    [ "$(grep -oF "$2" <<<"$BODY" | wc -l)" -eq "$1" ] || fail "this isn't there $1 time(s): $2, in $BODY"
}

echo "  the stand-ins have no made-up messages"
if docker logs "$CONTAINER" 2>&1 | grep -qF 'STAND_IN_MESSAGES'; then fail "the server writes made-up messages in the chats of the stand-ins"; fi

echo "  the endpoints require a session"
request "$URL"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data '{"connected":true}' "$URL"
expect_status 401

cookie="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"

echo "  it's disconnected until it's first connected, which takes the Discord credentials"
sql 'delete from discord_credentials' >/dev/null
json GET "$URL"
expect_status 200
expect_body_contains '{"ok":true,"connected":false,"updatedBy":null,"updatedAt":null,"state":"disconnected","pausedUntil":null,"error":null,"chatAddress":null}'
set_connected true
expect_status 409
json PUT "${BASE_URL}/api/admin/chat/discord" '{"botToken":"relay-token","channelId":"1234567890"}'
expect_status 200
json GET "$URL"
expect_body_contains '"chatAddress":"/api/chat-stand-in/channel"'
connect_youtube
set_connected true
expect_status 200
expect_body "\"connected\":true,\"updatedBy\":\"${ADMIN_EMAIL}\",\"updatedAt\":\"[^\"]+\",\"state\":\"waiting\""

echo "  it copies the messages of a live, as they're written"
request --request POST "${YOUTUBE}/live"
expect_status 200
json GET "$URL"
expect_body_contains '"state":"active"'
write_on_youtube 'relay-first'
wait_for "$POSTED_URL" '**[YouTube] Relay Viewer** : relay-first'

echo "  it copies the messages of Discord, those of bots included, but no copy"
write_on_discord 'relay-from-member'
write_on_discord 'relay-from-bot' true
write_on_discord '**[YouTube] Relay Viewer** : relay-old-copy' true
write_on_discord 'relay-from-member-last'
wait_for "${YOUTUBE}/chat" '[Discord] relay.member : relay-from-member-last'
expect_times 1 'relay-first'
expect_times 1 '[Discord] relay.member : relay-from-member"'
expect_times 1 '[Discord] relay.member : relay-from-bot"'
expect_body_lacks 'relay-old-copy'

echo "  once it's disconnected, nothing more is copied, nor what was written meanwhile once it's connected again"
set_connected false
expect_status 200
expect_body_contains '"connected":false'
expect_body_contains '"state":"disconnected"'
write_on_youtube 'relay-while-disconnected'
write_on_discord 'relay-while-disconnected'
sleep 1
set_connected true
expect_status 200
sleep 1
write_on_discord 'relay-member-reconnected'
wait_for "${YOUTUBE}/chat" '[Discord] relay.member : relay-member-reconnected'
write_on_youtube 'relay-viewer-reconnected'
# By then, the chat was read again since the copies above were written in it.
wait_for "$POSTED_URL" 'relay-viewer-reconnected'
expect_body_lacks 'relay-while-disconnected'
expect_body_lacks 'relay.member'
expect_times 1 'relay-first'
request "${YOUTUBE}/chat"
expect_body_lacks '[Discord] relay.member : relay-while-disconnected'
expect_body_lacks '**[YouTube]'
expect_times 1 'relay-from-member"'

echo "  the messages and their authors are never logged"
set_connected false
request --request DELETE "${YOUTUBE}/live"
expect_status 200
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -qF 'Copying messages between the chat of a YouTube live and Discord' <<<"$logs" || fail "the server didn't log that it copied messages"
if grep -qE 'relay-first|Relay Viewer|relay-from-member|relay\.member' <<<"$logs"; then fail "the server logged a message, or its author"; fi

# As the checks after this one expect it.
json DELETE "${BASE_URL}/api/admin/video/google-login"
expect_status 200
