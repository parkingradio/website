#!/usr/bin/env bash
#
# Checks the Google login with which the server acts as the YouTube channel against a real database, with the stand-in
# for Google that .env.example has the server use (YOUTUBE_STAND_IN), which accepts any client in the right format, and
# always connects Parking Radio's channel:
# - the endpoints require a session
# - connecting needs a client, which is checked without being saved, then saved
# - the channel is connected with what the browser comes back with, once, and connected again, which replaces the login
# - another channel's id refuses the login, which is kept, and works again once the id is put back
# - disconnecting forgets the login, and keeps the client
# - the secret and the refresh token are in the database, but never sent back, nor logged

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.41
readonly URL="${BASE_URL}/api/admin/video/google-login"
readonly CLIENT_URL="${BASE_URL}/api/admin/video/google-client"
readonly CREDENTIALS_URL="${BASE_URL}/api/admin/video/credentials"
readonly CLIENT_ID='integration.apps.googleusercontent.com'
readonly SECRET='GOCSPX-integration-secret-9b1c'
readonly CLIENT_BODY="{\"clientId\":\"${CLIENT_ID}\",\"clientSecret\":\"${SECRET}\"}"
readonly REFRESH_TOKEN='stand-in-refresh-token'
# The stand-in's channel, and another one.
readonly CHANNEL_ID='UCvMw4qUIPPwkcZmBRRS0vNA'
readonly OTHER_CHANNEL_ID='UC_other-channel-0123456'
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# enter_channel <id> -- enter the YouTube credentials with this channel.
enter_channel() {
    json PUT "$CREDENTIALS_URL" "{\"channelId\":\"$1\",\"apiKey\":\"AIza-integration-google-login\"}"
    expect_status 200
}

# start_login -- start connecting the channel, and set `state` to the state the browser comes back with.
start_login() {
    json POST "${URL}/start"
    expect_status 200
    expect_body '"address":"/admin/configuration/youtube\?code=stand-in&state=[0-9a-f]{64}"'
    state="$(body_field address | sed 's/.*state=//')"
}

# finish_login -- connect the channel with `state`.
finish_login() {
    json POST "$URL" "{\"code\":\"stand-in\",\"state\":\"${state}\"}"
}

echo "  the endpoints require a session"
request "$URL"
expect_status 401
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
enter_channel "$CHANNEL_ID"

echo "  there's neither a client nor a login to begin with, and connecting needs a client"
json GET "$URL"
expect_status 200
expect_body_contains '"redirectAddress":"http://localhost:5173/admin/configuration/youtube","client":null,"login":null}'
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

echo "  another channel's id refuses the login, which is kept, and works again once the id is put back"
enter_channel "$OTHER_CHANNEL_ID"
json GET "$URL"
expect_status 200
expect_body_contains "\"error\":\"The login's channel isn't the one entered with the YouTube credentials\""
start_login
finish_login
expect_status 400
expect_body_contains "@parkingdotradio (${CHANNEL_ID}), not the one entered"
enter_channel "$CHANNEL_ID"
json GET "$URL"
expect_body_contains '"error":null'

echo "  disconnecting forgets the login, and keeps the client"
json DELETE "$URL"
expect_status 200
expect_body_contains "\"client\":{\"clientId\":\"${CLIENT_ID}\""
expect_body_contains '"login":null'
[ "$(sql 'select count(*) from youtube_login')" = 0 ] || fail "the login is still there"

echo "  the secret, the refresh token and the state are never logged"
logs="$(docker logs --since "$since" "$CONTAINER" 2>&1)"
grep -qF 'Connected the YouTube channel' <<<"$logs" || fail "the server didn't log that the channel was connected"
for secret in "$SECRET" "$REFRESH_TOKEN" "$state"; do
    if grep -qF "$secret" <<<"$logs"; then fail "the server logged a secret of the Google login"; fi
done
