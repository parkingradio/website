#!/usr/bin/env bash
#
# A team member can log in, use the session and log out, end to end against a real database and
# Cloudflare's real Turnstile endpoint. The server's unit tests mock the database and Turnstile, so
# this is what covers the migrations, password hashing, the session cookie and checking the token
# together.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.7
upper_email="$(printf '%s' "$ADMIN_EMAIL" | tr '[:lower:]' '[:upper:]')"

echo "  a wrong password is rejected"
login "$IP" "$ADMIN_EMAIL" not-the-password
expect_status 401

echo "  the right password is rejected without a Turnstile token"
login "$IP" "$ADMIN_EMAIL" "$ADMIN_PASSWORD" ''
expect_status 400
expect_body '^\{"ok":false,"error":"The anti-bot check failed, try again"\}$'
expect_no_header Set-Cookie

echo "  the team member logs in, whatever the case of the email"
login "$IP" "$upper_email" "$ADMIN_PASSWORD"
expect_status 200
expect_body_contains "\"email\":\"${ADMIN_EMAIL}\""
expect_header Set-Cookie 'session=[^;]+;.*HttpOnly'
expect_header Set-Cookie 'session=[^;]+;.*; *Secure(;|$)'

cookie="$(session_cookie)"

echo "  any other Turnstile token works too: Cloudflare checks it, with its test key, rather than the stand-in"
login "$IP" "$ADMIN_EMAIL" "$ADMIN_PASSWORD" another-token
expect_status 200

echo "  the session authenticates requests to team endpoints"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/me"
expect_status 200
expect_body_contains "\"email\":\"${ADMIN_EMAIL}\""

echo "  inviting from the admin pages needs the server to send emails, which it isn't set up for here"
request --header "Cookie: ${cookie}" --header 'Content-Type: application/json' \
    --data '{"email":"new-admin@integration.test","role":"admin"}' "${BASE_URL}/api/admin/invite"
expect_status 500

echo "  requests to team endpoints without a session are refused"
request "${BASE_URL}/api/admin/me"
expect_status 401

echo "  logging out clears the cookie"
request --request POST --header "Cookie: ${cookie}" "${BASE_URL}/api/auth/logout"
expect_status 200
expect_header Set-Cookie 'session=;'
