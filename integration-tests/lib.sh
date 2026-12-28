#!/usr/bin/env bash
#
# Sourced by every check. Provides simple utilities to test and produce useful error messages
# on failure.

# -E makes the ERR trap below fire inside functions too. Without it, a command failing in a helper
# (e.g. curl failing to connect in `request`) would end the check without saying why.
set -Eeuo pipefail

trap 'echo "  FAILED ${0##*/}:${LINENO} -> ${BASH_COMMAND}" >&2' ERR

# Set by `request`, read by the expect_* helpers.
STATUS=""
BODY=""
HEADERS=""

_show_body() {
    echo "  actual status: ${STATUS}" >&2
    echo "  actual body:" >&2
    printf '%s\n' "$BODY" | head -10 | cut -c1-200 | sed 's/^/    /' >&2
}

# fail <message> -- fail the check, saying why.
fail() {
    echo "  $1" >&2
    exit 1
}

# request <curl args...> -- perform a request, capturing status, headers and body.
#
# Deliberately does not use --fail: a check asserts the status itself, and --fail would turn an
# unexpected one into a bare non-zero exit with nothing to read.
request() {
    local body_file header_file
    body_file="$(mktemp)"
    header_file="$(mktemp)"
    STATUS="$(curl --silent --output "$body_file" --dump-header "$header_file" \
        --write-out '%{http_code}' "$@")"
    BODY="$(cat "$body_file")"
    HEADERS="$(tr -d '\r' < "$header_file")"
    rm -f "$body_file" "$header_file"
}

# The token Cloudflare's test site key gives, which its test secret key, the server's in these checks (see .env.example),
# accepts, as it does any token but an empty one.
readonly TURNSTILE_TOKEN='XXXX.DUMMY.TOKEN.XXXX'

# login <client address> <email> <password> [<token>] -- attempt a login, as a client at that address, with that Turnstile
# token, or else TURNSTILE_TOKEN.
#
# Logins are rate limited per CF-Connecting-IP, so checks that log in use addresses of their own.
login() {
    request --header "CF-Connecting-IP: $1" --header 'Content-Type: application/json' \
        --data "{\"email\":\"$2\",\"password\":\"$3\",\"turnstileToken\":\"${4-$TURNSTILE_TOKEN}\"}" "${BASE_URL}/api/auth/login"
}

# session_of <email> <password> -- log in, as a client at the check's address (IP), and print the session cookie.
session_of() {
    login "$IP" "$1" "$2"
    expect_status 200
    session_cookie
}

# session_cookie -- the session cookie set by the last request, e.g. a login, as a Cookie header's value.
#
# The cookie is marked Secure, which curl won't send back over http://, so checks replay it by hand.
session_cookie() {
    printf '%s' "$HEADERS" | sed -n 's/^[Ss]et-[Cc]ookie: *\(session=[^;]*\).*/\1/p'
}

# server_node <args...> -- run node in the server's container, with its configuration, e.g. for one of its commands.
# stack.sh overrides it for the servers it runs without Docker.
server_node() {
    docker exec "$CONTAINER" node "$@"
}

# create_admin <args...> -- run the create-admin command where the server runs (see server_node), as tools/create-admin
# does in production, capturing what it prints (OUTPUT) and its exit status (EXIT_STATUS).
OUTPUT=""
EXIT_STATUS=""
#
# The output goes through a file rather than $(...), where the ERR trap above would report the command failing even when
# that's what the check expects.
create_admin() {
    local output_file
    output_file="$(mktemp)"
    EXIT_STATUS=0
    server_node server/dist/create-admin.js "$@" >"$output_file" 2>&1 || EXIT_STATUS=$?
    OUTPUT="$(cat "$output_file")"
    rm -f "$output_file"
}

# invite_token -- the token in the invite link the last create_admin printed.
invite_token() {
    printf '%s' "$OUTPUT" | sed -n 's/.*accept-invite?token=\([0-9a-f]*\).*/\1/p'
}

# accept_invite <token> <password> [curl args...] -- accept an invite, choosing a password.
accept_invite() {
    local token="$1" password="$2"
    shift 2
    request --header 'Content-Type: application/json' "$@" \
        --data "{\"token\":\"${token}\",\"password\":\"${password}\"}" "${BASE_URL}/api/auth/accept-invite"
}

# new_admin <email> <password> -- create a team member who accepted their invite, as the create-admin command does.
new_admin() {
    create_admin "$1"
    expect_output "Created admin $1."
    accept_invite "$(invite_token)" "$2"
    expect_status 200
}

# expect_output <string> -- expect what the last create_admin printed to contain the string, and it to have succeeded.
expect_output() {
    if [ "$EXIT_STATUS" != 0 ] || ! printf '%s' "$OUTPUT" | grep -Fq -- "$1"; then
        echo "  expected create-admin to succeed, saying: $1" >&2
        echo "  actual exit status: ${EXIT_STATUS}" >&2
        printf '%s\n' "$OUTPUT" | sed 's/^/    /' >&2
        exit 1
    fi
}

# photos_on_disk [<folder>] -- how many photos the server keeps in a folder, artists' unless it says collectives' or
# sessions' (their flyers), in the directory that stands in for the private bucket, without their sizes (see
# `sizes_on_disk`).
photos_on_disk() {
    _files_on_disk "${1:-artists}" | grep -cvE '\.w[0-9]+\.v2\.webp$' || true
}

# sizes_on_disk [<folder>] -- how many sizes of photos the server keeps in a folder, like `photos_on_disk`, by the end of
# their keys (see `sizeName` in server/src/artists/sizes.ts).
sizes_on_disk() {
    _files_on_disk "${1:-artists}" | grep -cE '\.w[0-9]+\.v2\.webp$' || true
}

_files_on_disk() {
    local folder="/tmp/private-bucket/$1"
    docker exec "$CONTAINER" sh -c "if [ -d '${folder}' ]; then find '${folder}' -type f; fi"
}

# content_name <file> -- the name of a photo or flyer that's this file, made from its content, as its key and its public
# URLs have it.
content_name() {
    sha256sum "$1" | cut -d' ' -f1
}

# flyer_path <file> -- the path under which the public gets the sizes of a flyer that's this file, e.g.
# `<path>/w320.v2.webp`: it's named after its content.
flyer_path() {
    printf '/api/events/flyers/%s' "$(content_name "$1")"
}

# cut_short <file> -- print the first half of the file, e.g. an image that then starts like one, but can't be read.
cut_short() {
    head -c "$(($(wc -c < "$1") / 2))" "$1"
}

# make_image <jpeg|png|webp> <width> <height> -- print an image of one colour in that format, with EXIF that has
# "PLANTED-MAKE" and "PLANTED-GPS" in it, so that a check can tell when it's gone, and the EXIF orientation 6, which says to
# turn it a quarter clockwise, as phones do for portraits. It's made by sharp, in the server's container.
make_image() {
    docker exec --workdir /app/server "$CONTAINER" node --eval "
        require('sharp')({ create: { width: $2, height: $3, channels: 3, background: '#2e86ab' } })
            .withExif({ IFD0: { Make: 'PLANTED-MAKE' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '46/1 48/1 0/1', GPSMapDatum: 'PLANTED-GPS' } })
            .withMetadata({ orientation: 6 })
            .$1()
            .toBuffer()
            .then((image) => process.stdout.write(image))"
}

# image_format <file> -- the format and the size of an image, as sharp reads it in the server's container, e.g.
# "webp 320x640".
image_format() {
    docker exec --interactive --workdir /app/server "$CONTAINER" node --eval "
        require('node:stream/consumers').buffer(process.stdin)
            .then((image) => require('sharp')(image).metadata())
            .then(({ format, width, height }) => console.log(format + ' ' + width + 'x' + height))" < "$1"
}

# body_field <name> -- the string field with this name in the body of the last request (in compact JSON, the last one if
# there are several).
body_field() {
    printf '%s' "$BODY" | sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p"
}

# body_id -- the "id" in the body of the last request, e.g. of what it created.
body_id() {
    body_field id
}

# first_id -- the first "id" in the body of the last request, e.g. that of a collective rather than its members'.
first_id() {
    printf '%s' "$BODY" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4
}

# sql <query> -- run a query in the database, and print its result, without headers or alignment.
sql() {
    docker exec "$PG" psql --quiet --no-align --tuples-only --username parking_radio --dbname parking_radio --command "$1"
}

# json <method> <url> [<body>] -- send a request with a JSON body, with the session cookie in `cookie`, e.g. a team
# member's.
json() {
    local body=()
    if [ -n "${3:-}" ]; then body=(--header 'Content-Type: application/json' --data "$3"); fi
    request --header "Cookie: ${cookie}" --request "$1" ${body[@]+"${body[@]}"} "$2"
}

# start_login -- start connecting the YouTube channel, as the admin whose session is in `cookie`, and set `state` to the
# state the browser comes back with, with the stand-in for Google.
start_login() {
    json POST "${BASE_URL}/api/admin/video/google-login/start"
    expect_status 200
    expect_body '"address":"/admin/configuration/youtube\?code=stand-in&state=[0-9a-f]{64}"'
    state="$(body_field address | sed 's/.*state=//')"
}

# finish_login -- connect the channel with `state`.
finish_login() {
    json POST "${BASE_URL}/api/admin/video/google-login" "{\"code\":\"stand-in\",\"state\":\"${state}\"}"
}

# connect_youtube -- enter an OAuth client, and connect the stand-in's YouTube channel with it.
connect_youtube() {
    json PUT "${BASE_URL}/api/admin/video/google-client" '{"clientId":"integration.apps.googleusercontent.com","clientSecret":"stand-in"}'
    expect_status 200
    start_login
    finish_login
    expect_status 200
}

# wait_for_sql <query> -- wait, for up to 10 seconds, for the query to return true.
wait_for_sql() {
    for _ in $(seq 1 100); do
        [ "$(sql "$1")" = t ] && return 0
        sleep 0.1
    done
    fail "timed out waiting for: $1"
}

# hold_row <table> <id> -- hold the row of the table with this id from another transaction, as an update would, until
# release_row, e.g. to have requests wait for it.
hold_row() {
    docker exec --env PGAPPNAME=lock-holder "$PG" psql --quiet --username parking_radio --dbname parking_radio --command \
        "begin; select from $1 where id = '$2' for no key update; select pg_sleep(30); commit;" >/dev/null 2>&1 &
    wait_for_sql "select exists (select from pg_stat_activity where application_name = 'lock-holder' and wait_event = 'PgSleep')"
}

# release_row -- let go of the row that hold_row holds.
release_row() {
    sql "select pg_cancel_backend(pid) from pg_stat_activity where application_name = 'lock-holder'" >/dev/null
}

# OAuth (see docs/design/server/oauth.md), as Claude connects to the server. The server's address, which is the issuer,
# is the dev server's, since MAIL_DOMAIN isn't set.
readonly ISSUER="http://localhost:5173"
readonly CLAUDE="https://claude.ai/oauth/mcp-oauth-client-metadata"
readonly CALLBACK="https://claude.ai/api/mcp/auth_callback"
readonly TOKEN_ENDPOINT="${BASE_URL}/api/oauth/token"
readonly AUTHORIZATION="${BASE_URL}/api/admin/oauth/authorization"

# A PKCE verifier, and its S256 challenge, for every authorization of this check.
readonly VERIFIER="$(openssl rand -hex 32)"
readonly CHALLENGE="$(printf '%s' "$VERIFIER" | openssl dgst -sha256 -binary | base64 | tr '+/' '-_' | tr -d '=\n')"

# authorize -- allow Claude as the team member of `cookie`, and print the code it gets.
authorize() {
    json POST "$AUTHORIZATION" "{\"response_type\":\"code\",\"client_id\":\"${CLAUDE}\",\"redirect_uri\":\"${CALLBACK}\",\
\"code_challenge\":\"${CHALLENGE}\",\"code_challenge_method\":\"S256\",\"state\":\"s\",\"allow\":true}"
    expect_status 200
    body_field redirect | sed -n 's/.*[?&]code=\([^&]*\).*/\1/p'
}

# exchange <code> -- exchange a code for tokens.
exchange() {
    request --data-urlencode grant_type=authorization_code --data-urlencode "code=$1" --data-urlencode "client_id=${CLAUDE}" \
        --data-urlencode "redirect_uri=${CALLBACK}" --data-urlencode "code_verifier=${VERIFIER}" \
        --data-urlencode "resource=${ISSUER}/mcp" "$TOKEN_ENDPOINT"
}

# refresh <refresh token> [<scope>] -- get new tokens with a refresh token.
refresh() {
    local scope=()
    if [ -n "${2:-}" ]; then scope=(--data-urlencode "scope=$2"); fi
    request --data-urlencode grant_type=refresh_token --data-urlencode "refresh_token=$1" \
        --data-urlencode "client_id=${CLAUDE}" ${scope[@]+"${scope[@]}"} "$TOKEN_ENDPOINT"
}

# mcp <JSON-RPC message> -- send a message to the MCP server, with the access token in `access`.
mcp() {
    request --header "Authorization: Bearer ${access}" --header 'Accept: application/json, text/event-stream' \
        --header 'Content-Type: application/json' --header 'MCP-Protocol-Version: 2025-11-25' --data "$1" "${BASE_URL}/mcp"
}

# token_hash <code or token> -- the hash the server keeps of it, in SQL.
token_hash() {
    printf "encode(sha256(convert_to('%s', 'UTF8')), 'hex')" "$1"
}

# connection_of <access token> -- the id of the connection with this access token, if there's one.
connection_of() {
    sql "select id from oauth_connections where access_token_hash = $(token_hash "$1")"
}

# expect_status <code>
expect_status() {
    if [ "$STATUS" != "$1" ]; then
        echo "  expected status $1" >&2
        _show_body
        exit 1
    fi
}

# expect_body <extended regex>
expect_body() {
    if ! printf '%s' "$BODY" | grep -Eq -- "$1"; then
        echo "  expected body to match: $1" >&2
        _show_body
        exit 1
    fi
}

# expect_body_contains <string>
expect_body_contains() {
    if ! printf '%s' "$BODY" | grep -Fq -- "$1"; then
        echo "  expected body to contain: $1" >&2
        _show_body
        exit 1
    fi
}

# expect_body_lacks <string>
expect_body_lacks() {
    if printf '%s' "$BODY" | grep -Fq -- "$1"; then
        echo "  expected body not to contain: $1" >&2
        _show_body
        exit 1
    fi
}

# expect_header <name> <extended regex>
#
# The name is matched case-insensitively, since HTTP does not fix a casing for it. The regex is
# grouped so that an alternation in it (e.g. 'a|b') applies to the value of that header only.
expect_header() {
    if ! printf '%s' "$HEADERS" | grep -iEq "^$1: *($2)"; then
        echo "  expected a $1 header matching: $2" >&2
        printf '%s\n' "$HEADERS" | sed 's/^/    /' >&2
        exit 1
    fi
}

# header_value <name> -- the value of the header with this name in the last response, matched case-insensitively, like
# expect_header's.
header_value() {
    printf '%s\n' "$HEADERS" | grep -i "^$1:" | sed 's/^[^:]*: *//'
}

# expect_no_header <name> -- matched case-insensitively, like expect_header's.
expect_no_header() {
    if printf '%s' "$HEADERS" | grep -iq "^$1:"; then
        echo "  expected no $1 header" >&2
        printf '%s\n' "$HEADERS" | sed 's/^/    /' >&2
        exit 1
    fi
}
