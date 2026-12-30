#!/usr/bin/env bash
#
# Checks the relay, which copies the chat of the YouTube channel's lives to Discord, against a real database, with the
# stand-ins for YouTube and Discord that .env.example has the server use:
# - the endpoints require a session
# - it's disconnected until it's first connected, which takes the Discord credentials
# - once it's connected, it waits for a live, then copies the messages of its chat, except those from before
# - once it's disconnected, nothing more is copied, and what was written meanwhile isn't either once it's connected again
# - neither the messages nor their authors are ever logged
# When it reads YouTube, and what it does when something fails, are tested by the server's own tests
# (server/src/chat/relay.test.ts).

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

# wait_for_posted <text> -- wait, for up to 20 seconds, for the text to be on Discord.
wait_for_posted() {
    for _ in $(seq 1 100); do
        request "$POSTED_URL"
        if [[ "$BODY" == *"$1"* ]]; then return 0; fi
        sleep 0.2
    done
    fail "timed out waiting for this on Discord: $1"
}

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
expect_body_contains '{"ok":true,"connected":false,"updatedBy":null,"updatedAt":null,"state":"disconnected","pausedUntil":null,"error":null}'
set_connected true
expect_status 409
json PUT "${BASE_URL}/api/admin/chat/discord" '{"botToken":"relay-token","channelId":"1234567890"}'
expect_status 200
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
wait_for_posted '**[YouTube] Relay Viewer** : relay-first'

echo "  once it's disconnected, nothing more is copied, nor what was written meanwhile once it's connected again"
set_connected false
expect_status 200
expect_body_contains '"connected":false'
expect_body_contains '"state":"disconnected"'
write_on_youtube 'relay-while-disconnected'
sleep 1
set_connected true
expect_status 200
sleep 1
write_on_youtube 'relay-reconnected'
wait_for_posted 'relay-reconnected'
request "$POSTED_URL"
expect_body_lacks 'relay-while-disconnected'
[ "$(grep -o 'relay-first' <<<"$BODY" | wc -l)" -eq 1 ] || fail "a message was copied twice"

echo "  the messages and their authors are never logged"
set_connected false
request --request DELETE "${YOUTUBE}/live"
expect_status 200
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -qF 'Copying the chat of a YouTube live to Discord' <<<"$logs" || fail "the server didn't log that it copied the chat"
if grep -qE 'relay-first|Relay Viewer' <<<"$logs"; then fail "the server logged a message, or its author"; fi

# As the checks after this one expect it.
json DELETE "${BASE_URL}/api/admin/video/google-login"
expect_status 200
