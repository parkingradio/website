#!/usr/bin/env bash
#
# Checks feature flags against a real database, with a flag saved before it was retired, as an older backup could have:
# - `GET /api/config` reads them from the database, off until they're turned on, leaving out the retired one, and is
#   never cached
# - the team endpoints require a session
# - turning a flag on or off is saved, and shows in `GET /api/config` right away
# - switching a retired flag, or one that doesn't exist, fails

source "$(dirname "$0")/lib.sh"

readonly FLAG='nouvelle-programmation'
readonly OTHER='nouvelles-archives'
readonly THIRD='nouvel-accueil'
readonly FOURTH='nouveau-menu'
readonly RETIRED='evenements-publics'
sql "insert into feature_flags (id, enabled, updated_by, updated_at)
     values ('${RETIRED}', true, 'admin@example.com', now())"

echo "  the configuration has every flag, off until it's turned on, but not the retired one, and is never cached"
request "${BASE_URL}/api/config"
expect_status 200
expect_body_contains "\"features\":{\"${FLAG}\":false,\"${OTHER}\":false,\"${THIRD}\":false,\"${FOURTH}\":false}"
expect_header 'Cache-Control' 'no-store'

echo "  the team endpoints require a session"
request "${BASE_URL}/api/admin/features"
expect_status 401
request --request PUT --header 'Content-Type: application/json' --data '{"enabled":true}' \
    "${BASE_URL}/api/admin/features/${FLAG}"
expect_status 401

login 198.51.100.20 "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

# switch <flag> <true|false> -- turn a flag on or off, as the team member.
switch() {
    request --header "Cookie: ${cookie}" --request PUT --header 'Content-Type: application/json' --data "{\"enabled\":$2}" \
        "${BASE_URL}/api/admin/features/$1"
}

echo "  the team sees every flag, but not the retired one"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/features"
expect_status 200
expect_body_contains "{\"ok\":true,\"total\":4,\"features\":[{\"id\":\"${FLAG}\",\"enabled\":false,\"updatedBy\":null,\"updatedAt\":null},{\"id\":\"${OTHER}\",\"enabled\":false,\"updatedBy\":null,\"updatedAt\":null},{\"id\":\"${THIRD}\",\"enabled\":false,\"updatedBy\":null,\"updatedAt\":null},{\"id\":\"${FOURTH}\",\"enabled\":false,\"updatedBy\":null,\"updatedAt\":null}]}"

echo "  a flag that's turned on is on for every page loaded after that, and so is one turned off"
switch "$FLAG" true
expect_status 200
expect_body_contains "\"enabled\":true,\"updatedBy\":\"${ADMIN_EMAIL}\""
request "${BASE_URL}/api/config"
expect_body_contains "\"features\":{\"${FLAG}\":true,\"${OTHER}\":false,\"${THIRD}\":false,\"${FOURTH}\":false}"
switch "$FLAG" false
expect_status 200
request "${BASE_URL}/api/config"
expect_body_contains "\"features\":{\"${FLAG}\":false,\"${OTHER}\":false,\"${THIRD}\":false,\"${FOURTH}\":false}"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/features"
expect_body_contains "\"enabled\":false,\"updatedBy\":\"${ADMIN_EMAIL}\""

echo "  a retired flag, or one that doesn't exist, can't be switched"
for flag in "$RETIRED" some-flag; do
    switch "$flag" true
    expect_status 404
done
