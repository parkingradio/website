#!/usr/bin/env bash
#
# The create-admin command, which creates a deployment's first team member (see tools/create-admin), end to end against
# a real database: it invites new team members, invites again those who haven't accepted their invite, and gives team
# members who already accepted theirs a link that resets their password. Its links' invites are looked up by their token
# as long as they can be used, and the server never logs the token.

source "$(dirname "$0")/lib.sh"

since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# look_up_invite <token> -- look an invite up by its token, as the page it links to does.
look_up_invite() {
    request "${BASE_URL}/api/auth/invite?token=$1"
}

# expect_unusable_invite <token> -- expect the invite to be refused, by the lookup, as one that can't be used.
expect_unusable_invite() {
    look_up_invite "$1"
    expect_status 400
    expect_body_contains '"invalidInvite":true'
}

readonly IP=198.51.100.16
readonly EMAIL="create-admin@integration.test"
readonly PENDING_EMAIL="pending@integration.test"
upper_email="$(printf '%s' "$EMAIL" | tr '[:lower:]' '[:upper:]')"

echo "  a new team member gets an invite link, with which they choose their password"
create_admin "$EMAIL"
expect_output "Created admin ${EMAIL}."
token="$(invite_token)"
look_up_invite "$token"
expect_status 200
expect_body_contains "\"email\":\"${EMAIL}\""
others_cookie="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"
accept_invite "$token" first-password --header "Cookie: ${others_cookie}"
expect_status 200
accept_headers="$HEADERS" # checked below, once the new team member is seen to log in
expect_unusable_invite "$token"
login "$IP" "$EMAIL" first-password
expect_status 200

echo "  which logs out whoever was logged in in that browser, e.g. the team member who invited them, but only there"
HEADERS="$accept_headers"
expect_header Set-Cookie 'session=;'
request --header "Cookie: ${others_cookie}" "${BASE_URL}/api/admin/me"
expect_status 200
expect_body_contains "\"email\":\"${ADMIN_EMAIL}\""

echo "  a team member who accepted their invite gets a link that resets their password, whatever the case of the email"
create_admin "$upper_email"
expect_output "is already on the team, as an admin: this link resets their password"
reset_token="$(invite_token)"

echo "  their password keeps working until the link is used"
login "$IP" "$EMAIL" first-password
expect_status 200
accept_invite "$reset_token" second-password
expect_status 200
login "$IP" "$EMAIL" first-password
expect_status 401
login "$IP" "$EMAIL" second-password
expect_status 200

echo "  a team member who hasn't accepted their invite gets a new one, and the earlier one stops working"
create_admin "$PENDING_EMAIL"
expect_output "Created admin ${PENDING_EMAIL}."
first_token="$(invite_token)"
create_admin "$PENDING_EMAIL"
expect_output "${PENDING_EMAIL} hadn't accepted their invite yet: earlier links no longer work."
expect_unusable_invite "$first_token"
accept_invite "$first_token" pending-password
expect_status 400
# Which leaves whoever was logged in in that browser so.
expect_no_header Set-Cookie
accept_invite "$(invite_token)" pending-password
expect_status 200

echo "  anything but a single email address is refused"
for args in "not-an-email" "" "${EMAIL} ${PENDING_EMAIL}"; do
    # shellcheck disable=SC2086 # split on purpose, into as many arguments as there are words
    create_admin $args
    if [ "$EXIT_STATUS" != 2 ]; then
        fail "expected create-admin ${args} to exit with 2, got ${EXIT_STATUS}: ${OUTPUT}"
    fi
done

echo "  the tokens of invites are never logged"
for logged in "$token" "$reset_token" "$first_token"; do
    if docker logs --since "$since" "$CONTAINER" 2>&1 | grep -qF "$logged"; then fail "the server logged an invite's token"; fi
done
