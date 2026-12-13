#!/usr/bin/env bash
#
# The team's roles, end to end against a real database: admins change others' roles, which take effect right away for
# their logged-in sessions, and end their connections that hold a scope the new role can't grant, and each endpoint
# refuses the roles it isn't for. The unit tests check every endpoint, for every role, against stand-ins for the stores.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.37
readonly STAFF_EMAIL="staff@roles.integration.test"
readonly RESIDENT_EMAIL="resident@roles.integration.test"

# Small images, for artists' and collectives' photos.
readonly PHOTOS="$(mktemp -d)"
trap 'rm -rf "$PHOTOS"' EXIT
make_image jpeg 64 48 > "${PHOTOS}/photo.jpg"
make_image png 48 64 > "${PHOTOS}/other.png"

# member_id <email> -- the id of the team member with this email.
member_id() {
    sql "select id from users where email = '$1'"
}

# change_role <id> <role> -- change a team member's role, as the team member of `cookie`.
change_role() {
    json PUT "${BASE_URL}/api/admin/team-members/$1/role" "{\"role\":\"$2\"}"
}

# expect_refused <message> -- expect the last request to have been refused for the team member's role.
expect_refused() {
    expect_status 403
    expect_body_contains "{\"ok\":false,\"error\":\"$1\"}"
}

# new_session -- add a session, as the team member of `cookie`, and print its id.
new_session() {
    request --header "Cookie: ${cookie}" --form-string 'session={"start":null,"durationMinutes":60,"type":"other","takeover":null,"application":null,"name":"ROLES","raEvent":null,"description":"","assignees":[]}' "${BASE_URL}/api/admin/sessions"
    expect_status 200
    printf '%s' "$BODY" | sed -n 's/.*"session":{"id":"\([^"]*\)".*/\1/p'
}

readonly ADMIN_COOKIE="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"
cookie="$ADMIN_COOKIE"
admin_id="$(member_id "$ADMIN_EMAIL")"

echo "  team members created with create-admin are admins"
new_admin "$STAFF_EMAIL" staff-password
new_admin "$RESIDENT_EMAIL" resident-password
json GET "${BASE_URL}/api/admin/team-members"
expect_body_contains "\"email\":\"${STAFF_EMAIL}\",\"role\":\"admin\""
staff_id="$(member_id "$STAFF_EMAIL")"
resident_id="$(member_id "$RESIDENT_EMAIL")"
staff_cookie="$(session_of "$STAFF_EMAIL" staff-password)"
resident_cookie="$(session_of "$RESIDENT_EMAIL" resident-password)"

echo "  each of them connects Claude, while they're admins"
cookie="$staff_cookie"
exchange "$(authorize)"
expect_status 200
staff_refresh="$(body_field refresh_token)"
cookie="$resident_cookie"
exchange "$(authorize)"
expect_status 200
resident_access="$(body_field access_token)"
resident_refresh="$(body_field refresh_token)"
resident_connection="$(connection_of "$resident_access")"

echo "  admins change others' roles, which says so, but not their own, nor to a role that isn't one"
cookie="$ADMIN_COOKIE"
change_role "$staff_id" staff
expect_status 200
expect_body_contains "\"teamMember\":{\"id\":\"${staff_id}\",\"email\":\"${STAFF_EMAIL}\",\"role\":\"staff\""
change_role "$resident_id" resident
expect_status 200
change_role "$admin_id" staff
expect_status 409
expect_body_contains '{"ok":false,"error":"You can'"'"'t change your own role"}'
change_role "$staff_id" owner
expect_status 400
change_role 00000000-0000-0000-0000-000000000000 staff
expect_status 404

echo "  which takes effect right away, for the logged-in sessions they already had: a resident changes the session they're among the assignees of, but not another"
cookie="$ADMIN_COOKIE"
mine="$(new_session)"
json PATCH "${BASE_URL}/api/admin/sessions/${mine}" "{\"assignees\":[\"${admin_id}\",\"${resident_id}\"]}"
expect_status 200
theirs="$(new_session)"
cookie="$resident_cookie"
json GET "${BASE_URL}/api/admin/me"
expect_status 200
expect_body_contains '"role":"resident"'
json PATCH "${BASE_URL}/api/admin/sessions/${mine}" "{\"name\":\"MINE\",\"assignees\":[\"${resident_id}\",\"${admin_id}\"]}"
expect_status 200
expect_body_contains '"name":"MINE"'
json PATCH "${BASE_URL}/api/admin/sessions/${theirs}" '{"name":"THEIRS"}'
expect_refused "Only staff, admins and the session's assignees can do this"

echo "  nor its assignees, and they don't add sessions, delete them, or approve conflicts, nor delete an artist"
json PATCH "${BASE_URL}/api/admin/sessions/${mine}" "{\"assignees\":[\"${resident_id}\"]}"
expect_refused "Only staff and admins can change a session's assignees"
request --header "Cookie: ${cookie}" --form-string 'session={"start":null,"durationMinutes":60,"type":"other","takeover":null,"application":null,"name":"ROLES","raEvent":null,"description":"","assignees":[]}' "${BASE_URL}/api/admin/sessions"
expect_refused 'Only staff and admins can do this'
json DELETE "${BASE_URL}/api/admin/sessions/${mine}"
expect_refused 'Only staff and admins can do this'
json PUT "${BASE_URL}/api/admin/calendar/conflicts/0123456789abcdef0123456789abcdef/approval" '{"reason":"Attendu"}'
expect_refused 'Only staff and admins can do this'
json DELETE "${BASE_URL}/api/admin/artists/00000000-0000-0000-0000-000000000000"
expect_refused 'Only staff and admins can do this'
json GET "${BASE_URL}/api/admin/radio/credentials"
expect_refused 'Only staff and admins can do this'
json GET "${BASE_URL}/api/admin/features"
expect_refused 'Only admins can do this'
change_role "$staff_id" resident
expect_refused 'Only admins can do this'
json GET "${BASE_URL}/api/admin/team-members"
expect_status 200

echo "  staff see the SoundCloud app, which the rotation needs, but not the rest of the configuration, nor change it or the team"
cookie="$staff_cookie"
json GET "${BASE_URL}/api/admin/radio/credentials"
expect_status 200
for endpoint in video/credentials radio/soundcloud-account chat/discord applications/recipients features calendar/feeds; do
    json GET "${BASE_URL}/api/admin/${endpoint}"
    expect_refused 'Only admins can do this'
done
json PUT "${BASE_URL}/api/admin/features/nouvelle-programmation" '{"enabled":true}'
expect_refused 'Only admins can do this'
json DELETE "${BASE_URL}/api/admin/team-members/${resident_id}"
expect_refused 'Only admins can do this'

echo "  a role that can't grant the scope of a connection ends it, while one that can keeps it"
refresh "$staff_refresh"
expect_status 200
expect_body_contains '"scope":"tools"'
[ "$(sql "select count(*) from oauth_connections where id = '${resident_connection}'")" = 0 ] || fail "expected the resident's connection to have ended"
refresh "$resident_refresh"
expect_status 400
expect_body_contains '"error":"invalid_grant"'
access="$resident_access"
mcp '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
expect_status 401

echo "  residents can't allow an app, since they can't grant any scope"
cookie="$resident_cookie"
json GET "${AUTHORIZATION}?response_type=code&client_id=${CLAUDE}&redirect_uri=${CALLBACK}&code_challenge=${CHALLENGE}&code_challenge_method=S256"
expect_status 400
expect_body_contains 'error=invalid_scope'

echo "  residents don't add artists or collectives, nor give artists or collectives photos, none of which are stored, nor change applications, but decide on them and note them"
cookie="$ADMIN_COOKIE"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"ROLES ARTIST"}' --form "photo=@${PHOTOS}/photo.jpg" "${BASE_URL}/api/admin/artists"
expect_status 200
artist="$(body_id)"
photo_key="$(sql "select photo_key from artists where id = '${artist}'")"
request --header "Cookie: ${cookie}" --form-string 'collective={"name":"ROLES COLLECTIVE","members":[{"id":"'"${artist}"'"}]}' --form "photo=@${PHOTOS}/photo.jpg" "${BASE_URL}/api/admin/collectives"
expect_status 200
collective="$(first_id)"
collective_photo_key="$(sql "select photo_key from collectives where id = '${collective}'")"
json POST "${BASE_URL}/api/admin/applications" "{\"artistId\":\"${artist}\",\"dates\":[\"2027-01-15\"],\"timeSlots\":[],\"performanceTypes\":[\"dj\"],\"otherPerformanceType\":\"\",\"details\":\"\"}"
expect_status 200
application="$(first_id)"
photos="$(photos_on_disk)"
collective_photos="$(photos_on_disk collectives)"
cookie="$resident_cookie"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"ROLES RESIDENT"}' --form "photo=@${PHOTOS}/other.png" "${BASE_URL}/api/admin/artists"
expect_refused 'Only staff and admins can do this'
[ "$(sql "select count(*) from artists where name = 'ROLES RESIDENT'")" = 0 ] || fail "expected no artist to be added"
request --header "Cookie: ${cookie}" --request PUT --form "photo=@${PHOTOS}/other.png" "${BASE_URL}/api/admin/artists/${artist}/photo"
expect_refused 'Only staff and admins can do this'
[ "$(sql "select photo_key from artists where id = '${artist}'")" = "$photo_key" ] || fail "expected the artist's photo to stay"
[ "$(photos_on_disk)" = "$photos" ] || fail "expected no photo to be stored"
request --header "Cookie: ${cookie}" --form-string 'collective={"name":"ROLES RESIDENT COLLECTIVE","members":[{"id":"'"${artist}"'"}]}' --form "photo=@${PHOTOS}/other.png" "${BASE_URL}/api/admin/collectives"
expect_refused 'Only staff and admins can do this'
[ "$(sql "select count(*) from collectives where name = 'ROLES RESIDENT COLLECTIVE'")" = 0 ] || fail "expected no collective to be added"
request --header "Cookie: ${cookie}" --request PUT --form "photo=@${PHOTOS}/other.png" "${BASE_URL}/api/admin/collectives/${collective}/photo"
expect_refused 'Only staff and admins can do this'
[ "$(sql "select photo_key from collectives where id = '${collective}'")" = "$collective_photo_key" ] || fail "expected the collective's photo to stay"
[ "$(photos_on_disk collectives)" = "$collective_photos" ] || fail "expected no photo of a collective to be stored"
json PATCH "${BASE_URL}/api/admin/applications/${application}" '{"details":"Changé"}'
expect_refused 'Only staff and admins can do this'
json PUT "${BASE_URL}/api/admin/applications/${application}/decision" '{"decision":"accepted"}'
expect_status 200
expect_body_contains '"decision":"accepted"'
json PUT "${BASE_URL}/api/admin/applications/${application}/notes" '{"notes":"Vu."}'
expect_status 200
expect_body_contains '"notes":"Vu."'
[ "$(sql "select details from applications where id = '${application}'")" = "" ] || fail "expected the application to stay as it was"

echo "  a role given back takes effect right away too"
cookie="$ADMIN_COOKIE"
change_role "$resident_id" admin
expect_status 200
cookie="$resident_cookie"
json PUT "${BASE_URL}/api/admin/features/nouvelle-programmation" '{"enabled":false}'
expect_status 200

echo "  invites take a role"
cookie="$ADMIN_COOKIE"
json POST "${BASE_URL}/api/admin/invite" '{"email":"invited@roles.integration.test"}'
expect_status 400
