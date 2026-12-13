#!/usr/bin/env bash
#
# Checks the credentials of the SoundCloud app the server reads SoundCloud through, against a real database. Saving them
# is checked by 033-rotation.sh, with the stand-in for SoundCloud, so this only checks what comes before that:
# - the endpoints require a session
# - there are none until they're entered, and Parking Radio's tracks can't be listed until then
# - credentials that aren't valid are refused before SoundCloud is asked about them
# - Parking Radio's account can't be entered until they are, and the tracks can't be listed until it is, after which it's
#   saved as the stand-in for SoundCloud finds it, from its name or a link to it

source "$(dirname "$0")/lib.sh"

readonly URL="${BASE_URL}/api/admin/radio/credentials"

echo "  the endpoints require a session"
request "$URL"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data '{"clientId":"id","clientSecret":"secret"}' "$URL"
expect_status 401
request --request POST --header 'Content-Type: application/json' --data '{"clientId":"id","clientSecret":"secret"}' "${URL}/check"
expect_status 401

login 198.51.100.21 "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

echo "  there are no credentials until they're entered"
# Which other checks may have entered (e.g. 033-rotation.sh).
sql "delete from soundcloud_credentials" >/dev/null
request --header "Cookie: ${cookie}" "$URL"
expect_status 200
expect_body_contains '{"ok":true,"credentials":null}'
request "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 401
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 503
expect_body '^\{"ok":false,"error":"The credentials of the SoundCloud app have not been entered yet"\}$'

echo "  blank credentials are refused, and can't be checked either"
request --header "Cookie: ${cookie}" --request PUT --header 'Content-Type: application/json' \
    --data '{"clientId":" ","clientSecret":"secret"}' "$URL"
expect_status 400
request --header "Cookie: ${cookie}" --request POST --header 'Content-Type: application/json' \
    --data '{"clientId":"id","clientSecret":" "}' "${URL}/check"
expect_status 400
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains '{"ok":true,"credentials":null}'

readonly ACCOUNT="${BASE_URL}/api/admin/radio/soundcloud-account"

echo "  Parking Radio's account requires a session, can't be entered until the credentials are, nor the tracks listed until it is"
request "$ACCOUNT"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data '{"account":"parkingdotradio"}' "$ACCOUNT"
expect_status 401
# Which other checks may have entered (e.g. 035-recordings.sh).
sql "delete from soundcloud_account" >/dev/null
json GET "$ACCOUNT"
expect_status 200
expect_body '^\{"ok":true,"account":null\}$'
json PUT "$ACCOUNT" '{"account":"not a name"}'
expect_status 400
expect_body '^\{"ok":false,"error":"Not a SoundCloud account'"'"'s name or link"\}$'
json PUT "$ACCOUNT" '{"account":"parkingdotradio"}'
expect_status 409
expect_body '^\{"ok":false,"error":"The credentials of the SoundCloud app have not been entered yet"\}$'
json PUT "$URL" '{"clientId":"stand-in","clientSecret":"stand-in"}'
expect_status 200
json GET "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 503
expect_body '^\{"ok":false,"error":"Parking Radio'"'"'s SoundCloud account has not been entered yet"\}$'

echo "  then it's saved as SoundCloud finds it, from its name or a link to it, and the tracks are listed"
json PUT "$ACCOUNT" '{"account":" https://m.soundcloud.com/ParkingDotRadio/3tons?si=x "}'
expect_status 200
expect_body "^\\{\"ok\":true,\"account\":\\{\"url\":\"https://soundcloud.com/parkingdotradio\",\"updatedBy\":\"${ADMIN_EMAIL}\",\"updatedAt\":\""
[ "$(sql "select user_urn from soundcloud_account")" != '' ] || fail "expected the account's URN to be saved"
json GET "$ACCOUNT"
expect_body_contains '"url":"https://soundcloud.com/parkingdotradio"'
json GET "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 200
