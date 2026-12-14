#!/usr/bin/env bash
#
# Checks the credentials of the SoundCloud app the server reads SoundCloud through, with Parking Radio's account, against
# a real database, with the stand-in for SoundCloud. How the rotation reads through them is checked by 033-rotation.sh:
# - the endpoints require a session
# - there are none until they're entered, and Parking Radio's tracks can't be listed until then
# - credentials that aren't valid are refused before SoundCloud is asked about them, an account too
# - they're saved with Parking Radio's account as the stand-in for SoundCloud finds it, from its name or a link to it,
#   and the tracks can't be listed while the credentials have none

source "$(dirname "$0")/lib.sh"

readonly URL="${BASE_URL}/api/admin/radio/credentials"

echo "  the endpoints require a session"
request "$URL"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data '{"clientId":"id","clientSecret":"secret","account":"a"}' "$URL"
expect_status 401
request --request POST --header 'Content-Type: application/json' --data '{"clientId":"id","clientSecret":"secret","account":"a"}' "${URL}/check"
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
    --data '{"clientId":" ","clientSecret":"secret","account":"a"}' "$URL"
expect_status 400
request --header "Cookie: ${cookie}" --request POST --header 'Content-Type: application/json' \
    --data '{"clientId":"id","clientSecret":" ","account":"a"}' "${URL}/check"
expect_status 400
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains '{"ok":true,"credentials":null}'

echo "  an account that isn't a name or a link, or a blank one, is refused"
json PUT "$URL" '{"clientId":"stand-in","clientSecret":"stand-in","account":"not a name"}'
expect_status 400
expect_body '^\{"ok":false,"error":"Not a SoundCloud account'"'"'s name or link"\}$'
json POST "${URL}/check" '{"clientId":"stand-in","clientSecret":"stand-in","account":" "}'
expect_status 400
json GET "$URL"
expect_body_contains '{"ok":true,"credentials":null}'

echo "  they're saved with the account as SoundCloud finds it, from its name or a link to it, and the tracks are listed"
json POST "${URL}/check" '{"clientId":"stand-in","clientSecret":"stand-in","account":"parkingdotradio"}'
expect_status 200
expect_body '^\{"ok":true\}$'
json PUT "$URL" '{"clientId":"stand-in","clientSecret":"stand-in","account":" https://m.soundcloud.com/ParkingDotRadio/3tons?si=x "}'
expect_status 200
expect_body "^\\{\"ok\":true,\"credentials\":\\{\"clientId\":\"stand-in\",\"account\":\"https://soundcloud.com/parkingdotradio\",\"updatedBy\":\"${ADMIN_EMAIL}\",\"updatedAt\":\""
[ "$(sql "select account_urn from soundcloud_credentials")" != '' ] || fail "expected the account's URN to be saved"
json GET "$URL"
expect_body_contains '"account":"https://soundcloud.com/parkingdotradio"'
json GET "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 200

echo "  the tracks can't be listed while the credentials have no account, e.g. when they were saved before it was entered"
sql "update soundcloud_credentials set account_urn = null, account_url = null" >/dev/null
json GET "$URL"
expect_body_contains '"account":null'
json GET "${BASE_URL}/api/admin/radio/soundcloud-tracks"
expect_status 503
expect_body '^\{"ok":false,"error":"Parking Radio'"'"'s SoundCloud account has not been entered yet"\}$'
