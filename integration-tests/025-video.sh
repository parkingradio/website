#!/usr/bin/env bash
#
# Checks the channel's lives, and the YouTube credentials they're read with, against a real
# database, with the stand-in for YouTube that .env.example has the server use (YOUTUBE_STAND_IN), which accepts any
# credentials in the right format, and simulates lives:
# - the credentials' endpoints, and the live's, require a session
# - there are none until they're entered, and no live is detected, nor video listed
# - credentials that aren't valid are refused before YouTube is asked about them
# - a key with a line break in it is refused too, without being quoted in the response or the logs
# - credentials in the right format are saved, with the channel's handle, and read through right away
# - a live that's scheduled, then started, then ended, is seen as soon as the stand-in responds, by the team, and
#   publicly once it has started, without the scheduled lives, and the server logs when it starts detecting it, and when
#   it stops, but never the key
# The reads every 30 seconds are tested by the server's own tests (server/src/video/reads.test.ts).

source "$(dirname "$0")/lib.sh"

readonly URL="${BASE_URL}/api/admin/video/credentials"
readonly CHANNEL_ID='UCvMw4qUIPPwkcZmBRRS0vNA'
readonly SECRET='AIza-integration-secret-5d2e'
readonly LIVE_URL="${BASE_URL}/api/admin/video/live"
readonly STAND_IN="${BASE_URL}/api/youtube-stand-in"
readonly ON_AIR_URL="${BASE_URL}/api/on-air"
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "  the credentials' endpoints, and the live's, require a session"
request "$URL"
expect_status 401
request "$LIVE_URL"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\"key\"}" "$URL"
expect_status 401
request --request POST --header 'Content-Type: application/json' --data "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\"key\"}" "${URL}/check"
expect_status 401

login 198.51.100.31 "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

echo "  there are no credentials until they're entered, and no live is detected"
request --header "Cookie: ${cookie}" "$URL"
expect_status 200
expect_body_contains '{"ok":true,"credentials":null}'
request --header "Cookie: ${cookie}" "$LIVE_URL"
expect_status 200
expect_body_contains '{"ok":true,"credentialsEntered":false,"live":null,"scheduled":[],"error":null}'
request "${BASE_URL}/api/admin/video/youtube-videos"
expect_status 401
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/video/youtube-videos"
expect_status 503
expect_body '^\{"ok":false,"error":"The YouTube credentials have not been entered yet"\}$'

echo "  a blank key, or a channel id that isn't one, is refused, and can't be checked either"
request --header "Cookie: ${cookie}" --request PUT --header 'Content-Type: application/json' \
    --data "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\" \"}" "$URL"
expect_status 400
request --header "Cookie: ${cookie}" --request PUT --header 'Content-Type: application/json' \
    --data '{"channelId":"@parkingradio","apiKey":"key"}' "$URL"
expect_status 400
expect_body_contains 'Not a YouTube channel'
request --header "Cookie: ${cookie}" --request POST --header 'Content-Type: application/json' \
    --data "{\"channelId\":\"${CHANNEL_ID},${CHANNEL_ID}\",\"apiKey\":\"key\"}" "${URL}/check"
expect_status 400
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains '{"ok":true,"credentials":null}'

echo "  a key with a line break in it is refused, and can't be checked either, without being quoted in the response or the logs"
request --header "Cookie: ${cookie}" --request PUT --header 'Content-Type: application/json' \
    --data "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\"${SECRET}\\nline\"}" "$URL"
expect_status 400
expect_body_contains 'Not a YouTube API key'
expect_body_lacks "$SECRET"
request --header "Cookie: ${cookie}" --request POST --header 'Content-Type: application/json' \
    --data "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\"${SECRET}\\nline\"}" "${URL}/check"
expect_status 400
expect_body_contains 'Not a YouTube API key'
expect_body_lacks "$SECRET"
echo "  credentials in the right format are saved, with the channel's handle, and read through right away"
json PUT "$URL" "{\"channelId\":\"${CHANNEL_ID}\",\"apiKey\":\"${SECRET}\"}"
expect_status 200
expect_body_contains "\"channelId\":\"${CHANNEL_ID}\",\"handle\":\"@parkingdotradio\",\"updatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select handle from youtube_credentials")" = '@parkingdotradio' ] || fail "expected the channel's handle to be saved"
expect_body_contains '"error":null'
expect_body_lacks "$SECRET"
json GET "$LIVE_URL"
expect_body_contains '{"ok":true,"credentialsEntered":true,"live":null,"scheduled":[],"error":null}'

echo "  a live that's scheduled, then started, then ended, is seen as soon as the stand-in responds, and logged"
request --request POST "${STAND_IN}/scheduled"
expect_status 200
live="$(body_id)"
json GET "$LIVE_URL"
expect_body_contains "\"live\":null,\"scheduled\":[{\"id\":\"${live}\","
expect_body_contains '"scheduledStart":"'
request "$ON_AIR_URL"
expect_body_contains '{"ok":true,"live":null,'
expect_body_lacks "$live"
request --request POST "${STAND_IN}/live"
expect_status 200
expect_body_contains "{\"ok\":true,\"video\":{\"id\":\"${live}\",\"title\":\""
json GET "$LIVE_URL"
expect_body_contains "\"live\":{\"id\":\"${live}\","
expect_body_contains '"startedAt":"'
expect_body_contains '"scheduled":[]'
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

if grep -qF "$SECRET" <<<"$logs"; then fail "the server logged the YouTube key"; fi
