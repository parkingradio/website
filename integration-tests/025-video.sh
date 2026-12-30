#!/usr/bin/env bash
#
# Checks the YouTube channel's Google login, and the channel's lives, which are read through it, against a real database,
# with the stand-ins for YouTube and Google that .env.example has the server use (YOUTUBE_STAND_IN), which accept any client
# in the right format, always connect Parking Radio's channel, and simulate lives:
# - the endpoints require a session
# - until the channel is connected, no live is detected, nor video listed
# - connecting needs a client, which is checked without being saved, then saved
# - the channel is connected with what the browser comes back with, once, and connected again, which replaces the login
# - a live that's scheduled, then started, then ended, is seen as soon as the stand-in responds, by the team, and
#   publicly once it has started, without the scheduled lives, or the page of its chat, which the team gets, and the
#   server logs when it starts detecting it, and when it stops
# - another client than the login's stops it from working, which is said, and logged as an error, until it's put back
# - another channel than the one connected is refused
# - disconnecting drops the live, forgets the login, and keeps the client
# - the secret and the refresh token are in the database, but never sent back, nor logged
# How often the server reads YouTube on its own is tested by the server's own tests (server/src/video/reads.test.ts).

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.31
readonly URL="${BASE_URL}/api/admin/video/google-login"
readonly CLIENT_URL="${BASE_URL}/api/admin/video/google-client"
readonly LIVE_URL="${BASE_URL}/api/admin/video/live"
readonly VIDEOS_URL="${BASE_URL}/api/admin/video/youtube-videos"
readonly STAND_IN="${BASE_URL}/api/youtube-stand-in"
readonly ON_AIR_URL="${BASE_URL}/api/on-air"
readonly CHANNEL_ID='UCvMw4qUIPPwkcZmBRRS0vNA'
readonly CLIENT_ID='integration.apps.googleusercontent.com'
readonly SECRET='GOCSPX-integration-secret-9b1c'
readonly CLIENT_BODY="{\"clientId\":\"${CLIENT_ID}\",\"clientSecret\":\"${SECRET}\"}"
readonly REFRESH_TOKEN='stand-in-refresh-token'
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# start_live -- start a live, and set `live` to its video's id.
start_live() {
    request --request POST "${STAND_IN}/live"
    expect_status 200
    live="$(body_id)"
}

echo "  the endpoints require a session"
for endpoint in "$URL" "$LIVE_URL" "$VIDEOS_URL"; do
    request "$endpoint"
    expect_status 401
done
request --request PUT --header 'Content-Type: application/json' --data "$CLIENT_BODY" "$CLIENT_URL"
expect_status 401
request --request POST --header 'Content-Type: application/json' --data "$CLIENT_BODY" "${CLIENT_URL}/check"
expect_status 401
request --request POST "${URL}/start"
expect_status 401
request --request POST --header 'Content-Type: application/json' --data '{"code":"a","state":"b"}' "$URL"
expect_status 401
request --request DELETE "$URL"
expect_status 401

cookie="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"

echo "  until the channel is connected, no live is detected, nor video listed, and connecting needs a client"
json GET "$URL"
expect_status 200
expect_body_contains '"redirectAddress":"http://localhost:5173/admin/configuration/youtube","client":null,"login":null}'
start_live
json GET "$LIVE_URL"
expect_status 200
expect_body_contains '{"ok":true,"connected":false,"live":null,"scheduled":[],"error":null}'
request --request DELETE "${STAND_IN}/live"
json GET "$VIDEOS_URL"
expect_status 503
expect_body '^\{"ok":false,"error":"The YouTube channel is not connected"\}$'
json POST "${URL}/start"
expect_status 409

echo "  a client is checked without being saved, then saved, and its secret is never sent back"
json PUT "$CLIENT_URL" "{\"clientId\":\"${SECRET}\",\"clientSecret\":\"${CLIENT_ID}\"}"
expect_status 400
expect_body_contains "Not a Google OAuth client's ID"
expect_body_lacks "$SECRET"
json POST "${CLIENT_URL}/check" "$CLIENT_BODY"
expect_status 200
[ "$(sql 'select count(*) from google_client')" = 0 ] || fail "checking the client saved it"
json PUT "$CLIENT_URL" "$CLIENT_BODY"
expect_status 200
expect_body_contains "\"client\":{\"clientId\":\"${CLIENT_ID}\",\"updatedBy\":\"${ADMIN_EMAIL}\""
expect_body_lacks "$SECRET"
[ "$(sql 'select client_secret from google_client')" = "$SECRET" ] || fail "the client's secret wasn't saved"

echo "  the channel is connected, only once for each time it's started, and can be connected again"
start_login
finish_login
expect_status 200
expect_body "\"login\":\{\"channelId\":\"${CHANNEL_ID}\",\"handle\":\"@parkingdotradio\",\"connectedBy\":\"${ADMIN_EMAIL}\",\"connectedAt\":\"[^\"]+\",\"error\":null\}"
expect_body_lacks "$REFRESH_TOKEN"
[ "$(sql 'select refresh_token from youtube_login')" = "$REFRESH_TOKEN" ] || fail "the refresh token wasn't saved"
finish_login
expect_status 400
start_login
finish_login
expect_status 200
json GET "$LIVE_URL"
expect_body_contains '{"ok":true,"connected":true,"live":null,"scheduled":[],"error":null}'

echo "  a live that's scheduled, then started, then ended, is seen as soon as the stand-in responds, and logged"
request --request POST "${STAND_IN}/scheduled"
expect_status 200
scheduled="$(body_id)"
json GET "$LIVE_URL"
expect_body_contains "\"live\":null,\"scheduled\":[{\"id\":\"${scheduled}\","
expect_body_contains '"scheduledStart":"'
request "$ON_AIR_URL"
expect_body_contains '{"ok":true,"live":null,'
expect_body_lacks "$scheduled"
start_live
[ "$live" = "$scheduled" ] || fail "expected the scheduled live to start"
json GET "$LIVE_URL"
expect_body_contains "\"live\":{\"id\":\"${live}\","
expect_body_contains '"startedAt":"'
expect_body_contains '"chatPage":"/api/youtube-stand-in/chat-page"'
expect_body_contains '"scheduled":[]'
request "${STAND_IN}/chat-page"
expect_status 200
expect_body_contains 'Chat YouTube simulé'
request "$ON_AIR_URL"
expect_status 200
expect_body "^\\{\"ok\":true,\"live\":\\{\"id\":\"${live}\",\"title\":\"[^\"]+\",\"startedAt\":\"[^\"]+\"\\},\"current\":"
request --request DELETE "${STAND_IN}/live"
expect_status 200
expect_body_contains '{"ok":true}'
json GET "$LIVE_URL"
expect_body_contains '"live":null,"scheduled":[]'
request "$ON_AIR_URL"
expect_body_contains '{"ok":true,"live":null,'
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -F "The YouTube channel is live" <<<"$logs" | grep -qF "\"videoId\":\"${live}\"" || fail "the server didn't log that it detected the live"
grep -F "The YouTube channel is no longer live" <<<"$logs" | grep -qF "\"videoId\":\"${live}\"" || fail "the server didn't log that the live ended"

echo "  another client than the login's stops it from working, which is said, and logged, until it's put back"
readonly BROKEN='"error":"The login was made with another OAuth client than the one entered"'
json PUT "$CLIENT_URL" "{\"clientId\":\"other.apps.googleusercontent.com\",\"clientSecret\":\"${SECRET}\"}"
expect_status 200
expect_body_contains "$BROKEN"
json GET "$LIVE_URL"
expect_body_contains '"connected":true'
expect_body_contains "$BROKEN"
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -F "The YouTube channel's Google login doesn't work anymore" <<<"$logs" | grep -qF '"level":50' || fail "the server didn't log an error once the login didn't work"
json PUT "$CLIENT_URL" "$CLIENT_BODY"
expect_status 200
expect_body_contains '"error":null'

echo "  another channel than the one connected is refused, and the login stays"
# The stand-in always connects the same channel, so the one connected is made another.
sql "update youtube_login set channel_id = 'UC_other-channel-0123456', handle = '@madeup'" >/dev/null
start_login
finish_login
expect_status 400
expect_body "^\\{\"ok\":false,\"error\":\"This Google account's channel isn't the one connected: disconnect that one first\"\\}$"
[ "$(sql 'select handle from youtube_login')" = '@madeup' ] || fail "the login of the channel that was connected is gone"

echo "  disconnecting drops the live, forgets the login, and keeps the client"
start_live
request "$ON_AIR_URL"
expect_body_contains "\"live\":{\"id\":\"${live}\","
json DELETE "$URL"
expect_status 200
expect_body_contains "\"client\":{\"clientId\":\"${CLIENT_ID}\""
expect_body_contains '"login":null'
[ "$(sql 'select count(*) from youtube_login')" = 0 ] || fail "the login is still there"
request "$ON_AIR_URL"
expect_body_contains '{"ok":true,"live":null,'
request --request DELETE "${STAND_IN}/live"
expect_status 200

echo "  the secret, the refresh token and the state are never logged"
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -qF 'Connected the YouTube channel' <<<"$logs" || fail "the server didn't log that the channel was connected"
for secret in "$SECRET" "$REFRESH_TOKEN" "$state"; do
    if grep -qF "$secret" <<<"$logs"; then fail "the server logged a secret of the Google login"; fi
done
