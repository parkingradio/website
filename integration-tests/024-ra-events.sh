#!/usr/bin/env bash
#
# RA events are read from Resident Advisor, which the integration tests don't depend on: only what's refused before RA
# is asked is checked here.
# - the events are for the team, whatever the request sends
# - a time range that isn't one is refused

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.38
readonly URL="${BASE_URL}/api/admin/ra-events"

echo "  the events require a session, whatever the request sends"
request "$URL"
expect_status 401
expect_body '^\{"ok":false,"error":"Unauthorized"\}$'
request "${URL}?from=2026-11-14T21:00Z"
expect_status 401

cookie="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"

echo "  a time range that isn't one is refused, before RA is asked"
request --header "Cookie: ${cookie}" "${URL}?from=2026-11-14T21:00Z"
expect_status 400
expect_body_contains '{"ok":false,"error":"`from` must be a single date and time in Québec time, '

request --header "Cookie: ${cookie}" "${URL}?from=2026-11-14T21:00-05:00&to=2026-11-14T21:00-05:00"
expect_status 400
expect_body '^\{"ok":false,"error":"`from` must be before `to`"\}$'
