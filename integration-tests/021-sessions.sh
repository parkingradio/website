#!/usr/bin/env bash
#
# The team endpoints of sessions and sets work against a real database, in the server's Docker image. The server's unit
# tests fake the database, and its property-based tests (server/src/sessions/rules.db.test.ts) only check that the rules
# of sessions hold after random requests, so this is what covers the sessions, sets and set_performers tables: performers
# kept in order, with their names, types and takeovers, and the names they give, which follow their collective's, the
# checks that take the database (artists and collectives that exist), starts kept as instants and sets kept in their
# order, even while they're moved, added and deleted at the same time, or moved to another session, sessions listed
# those without a start first, then the most recent first, by artist, by takeover and by when they start, sets listed
# on their own, the rules of sessions (sessions don't overlap, a video or a track in at most one set, a cancelled
# session only has cancelled sets, and a takeover has a collective, which can't be deleted), with what's in the way in
# their 409s, including while other transactions change sessions, sets that add up to more than their session, a set's
# own track not being resolved again, what deleting an artist does to sets, and making a session a collective's
# takeover, or changing a set, while that collective, or one of its performers, is deleted, the applications
# sets and sessions come from, which applications list, their rules, and deleting them, even while a set is given one,
# what a rejected application keeps its sets and sessions from, even while they change,
# announcing a session, and its notes, and making a set a staff pick, or unlisting it, which don't count as changing them.
#
# These tests can't reach SoundCloud, so they only check what happens to a track's link before it's resolved.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.30
readonly NOBODY=00000000-0000-4000-8000-000000000000

readonly FILES="$(mktemp -d)"
trap 'rm -rf "$FILES"' EXIT
# Small images, a JPEG cut short, which starts like one, but can't be read, and a file that's neither.
make_image jpeg 64 48 > "${FILES}/flyer.jpg"
make_image png 48 64 > "${FILES}/flyer.png"
cut_short "${FILES}/flyer.jpg" > "${FILES}/cut.jpg"
printf '%%PDF-1.7' > "${FILES}/flyer.pdf"

login "$IP" "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

readonly SESSIONS="${BASE_URL}/api/admin/sessions"
readonly SETS="${BASE_URL}/api/admin/sets"
readonly ARTISTS="${BASE_URL}/api/admin/artists"
readonly COLLECTIVES="${BASE_URL}/api/admin/collectives"

# performers <id>... -- a set's performers, as JSON, from their ids.
#
# Writing them out where the set is sent wouldn't do: macOS's bash expands the braces of "[{...},{...}]" in a command
# substitution within double quotes.
performers() {
    local id list=""
    for id in "$@"; do
        list="${list:+${list},}{\"id\":\"${id}\"}"
    done
    printf '[%s]' "$list"
}

# session_json <start> <duration> [<more JSON fields>] -- a session, as JSON, starting at <start>, as JSON (e.g. a quoted
# date and time, or null), of guest mixes, with a name of its own, without a takeover, an application, an RA event or a
# description unless they're given (the last of two fields with the same name is the one that counts).
session_json() {
    printf '{"start":%s,"durationMinutes":%s,"type":"guest-mixes","takeover":null,"application":null,"name":"HAUTE RIVE TAKEOVER","raEvent":null,"description":"","assignees":[]%s}' \
        "$1" "$2" "${3:+,$3}"
}

# session_form <method> <url> <session JSON> [<curl args>...] -- add a session, as the team member, as
# multipart/form-data, with its fields as JSON in the "session" part, and the other parts given, e.g. its flyer.
session_form() {
    local method="$1" url="$2" fields="$3"
    shift 3
    request --header "Cookie: ${cookie}" --request "$method" --form-string "session=${fields}" "$@" "$url"
}

# collective_json <name> -- the profile of the collective Les Ondes, as JSON, with that name, and Ana as its artist.
collective_json() {
    printf '{"name":"%s","members":[{"id":"%s"}],"email":"ondes@sessions.test"}' "$1" "$ana"
}

# set_json <performers JSON> <duration> [<more JSON fields>] -- a set, as JSON, without links or applications unless
# they're given.
set_json() {
    printf '{"performers":%s,"durationMinutes":%s,"performanceTypes":["dj"],"otherPerformanceType":"","genres":[],"soundcloudTrack":null,"youtubeVideo":null,"applications":[]%s}' \
        "$1" "$2" "${3:+,$3}"
}

# session_ids -- the ids of the sessions in the body of the last request, in order, on one line.
session_ids() {
    printf '%s' "$BODY" | grep -o '{"id":"[^"]*","start"' | cut -d'"' -f4 | tr '\n' ' '
}

# set_ids -- the ids of the sets in the body of the last request, in order, on one line.
set_ids() {
    printf '%s' "$BODY" | grep -o '{"id":"[^"]*","performers"' | cut -d'"' -f4 | tr '\n' ' '
}

# expect_duration <set id> <duration> -- expect the body of the last request to have that set, with that duration, in
# minutes, or null.
expect_duration() {
    expect_body "\\{\"id\":\"$1\",\"performers\":\\[[^]]*\\],\"durationMinutes\":$2,"
}

# last_set -- the id of the set that was added last.
last_set() {
    sql "select id from sets order by created_at desc limit 1"
}

# expect_conflict <error> <session id> [<set id>] -- expect the last request to have failed with 409, with that session,
# and that set, or none, in the way.
expect_conflict() {
    expect_status 409
    expect_body_contains "\"error\":\"$1\",\"session\":{\"id\":\"$2\",\"start\""
    if [ -n "${3:-}" ]; then
        expect_body_contains "\"set\":{\"id\":\"$3\",\"performers\""
    else
        expect_body '"set":null}$'
    fi
}

# hold_sessions_lock <statements> -- run the statements in a transaction that takes the lock the server takes before it
# changes sessions or sets (SESSIONS_LOCK in server/src/sessions/store.ts), and that's only committed once
# release_sessions_lock is called, since it then waits for a lock that a gate holds until then. Returns once the
# transaction waits for the gate.
hold_sessions_lock() {
    docker exec --env PGAPPNAME=gate "$PG" psql --quiet --username parking_radio --dbname parking_radio --command \
        "select pg_advisory_lock(4242); select pg_sleep(30);" >/dev/null 2>&1 &
    wait_for_sql "select exists (select from pg_stat_activity where application_name = 'gate' and wait_event = 'PgSleep')"
    docker exec --env PGAPPNAME=holder "$PG" psql --quiet --username parking_radio --dbname parking_radio --command \
        "begin; select pg_advisory_xact_lock($((0x5e55))); $1 select pg_advisory_lock(4242); commit;" >/dev/null 2>&1 &
    wait_for_sql "select exists (select from pg_stat_activity where application_name = 'holder' and wait_event = 'advisory')"
}

# wait_for_sessions_lock [<count>] -- wait for that many requests (one by default) to wait for the lock that
# hold_sessions_lock holds.
wait_for_sessions_lock() {
    wait_for_sql "select count(*) = ${1:-1} from pg_stat_activity where wait_event = 'advisory' and query ilike 'select pg_advisory_xact_lock%'"
}

# release_sessions_lock -- let the transaction of hold_sessions_lock be committed.
release_sessions_lock() {
    sql "select pg_cancel_backend(pid) from pg_stat_activity where application_name = 'gate'" >/dev/null
}

# send_in_background <method> <url> <JSON> [<suffix>] -- send a request with a JSON body, as the team member, without
# waiting for its response, which wait_for_background then waits for. Its status and body are in ${FILES}/status and
# ${FILES}/body, or ${FILES}/status-<suffix> and ${FILES}/body-<suffix> with a suffix.
send_in_background() {
    local body=(--header 'Content-Type: application/json' --data "$3")
    # Sessions are added as multipart/form-data, with their fields as JSON (see session_form).
    if [ "$1" = POST ] && [[ "$2" =~ /api/admin/sessions$ ]]; then body=(--form-string "session=$3"); fi
    curl --silent --output "${FILES}/body${4:+-$4}" --write-out '%{http_code}' --header "Cookie: ${cookie}" --request "$1" \
        "${body[@]}" "$2" > "${FILES}/status${4:+-$4}" &
}

# delete_in_background <url> <name> -- delete what's at the URL, as the team member, without waiting for the response,
# whose status is then in ${FILES}/<name>.
delete_in_background() {
    curl --silent --output /dev/null --write-out '%{http_code}' --header "Cookie: ${cookie}" --request DELETE "$1" > "${FILES}/$2" &
}

# wait_for_background -- wait for every request sent in the background, then take the response of the one that
# send_in_background sent as the last request's, for the expect_* helpers.
wait_for_background() {
    wait
    STATUS="$(cat "${FILES}/status" 2>/dev/null || true)"
    BODY="$(cat "${FILES}/body" 2>/dev/null || true)"
}

echo "  sessions can't be listed without a session"
request "$SESSIONS"
expect_status 401

echo "  there are no sessions yet"
json GET "$SESSIONS"
expect_status 200
expect_body_contains '"total":0,"sessions":[]'

request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Ana"}' "$ARTISTS"
ana="$(first_id)"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Brume"}' "$ARTISTS"
brume="$(first_id)"
request --header "Cookie: ${cookie}" --form-string "collective=$(collective_json 'Les Ondes')" "$COLLECTIVES"
expect_status 200
ondes="$(first_id)"

echo "  an invalid session is explained, including one with the NUL character"
session_form POST "$SESSIONS" "$(session_json '"2026-11-14T21:00-05:00"' 0)"
expect_status 400
expect_body_contains '"error":"The duration must be a whole number of minutes, from 1 to 525949920"'
# Postgres can't keep it.
session_form POST "$SESSIONS" "$(session_json '"2026-11-14T21:00-05:00"' 240 '"name":"HAUTE\u0000RIVE"')"
expect_status 400
expect_body_contains '"error":"Text can'"'"'t contain the NUL character"'
session_form POST "$SESSIONS" "$(session_json '"2026-11-14T21:00-05:00"' 240 '"raEvent":"https://ra.co/events/6683745\u0000"')"
expect_status 400

echo "  a session can last several days, but ends by the start of the year 3000, in UTC"
session_form POST "$SESSIONS" "$(session_json '"2027-06-11T18:00-04:00"' 3360)"
expect_status 200
weekend="$(first_id)"
expect_body_contains '"start":"2027-06-11T18:00:00-04:00","end":"2027-06-14T02:00:00-04:00","durationMinutes":3360'
json DELETE "${SESSIONS}/${weekend}"
expect_status 200
session_form POST "$SESSIONS" "$(session_json '"2999-12-31T18:00-05:00"' 61)"
expect_status 400
expect_body_contains '"error":"A session ends by the start of the year 3000, in UTC"'

echo "  a session is added, as planned, without sets, and read back with its takeover, its start and end in Québec time and its RA event reduced"
session_form POST "$SESSIONS" "$(session_json '"2026-11-14T21:00-05:00"' 240 "\"type\":\"takeover\",\"takeover\":\"${ondes}\",\"raEvent\":\"https://fr.ra.co/events/6683745\"")"
expect_status 200
first="$(first_id)"
json GET "${SESSIONS}/${first}"
expect_status 200
expect_body_contains "\"start\":\"2026-11-14T21:00:00-05:00\",\"end\":\"2026-11-15T01:00:00-05:00\",\"durationMinutes\":240,\"type\":\"takeover\",\"takeover\":{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"}"
expect_body_contains '"name":"HAUTE RIVE TAKEOVER","title":"HAUTE RIVE TAKEOVER","raEvent":{"id":"6683745","url":"https://ra.co/events/6683745"},"description":"","effectiveDescription":"LIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC","hasFlyer":false,"sets":[]'
expect_body_contains "\"createdBy\":\"${ADMIN_EMAIL}\",\"updatedBy\":null,\"updatedAt\":null,\"status\":\"planned\",\"statusUpdatedBy\":null"

echo "  a session is announced, and un-announced, which says who did it, apart from who changed it"
json PUT "${SESSIONS}/${first}/announced" '{"announced":true}'
expect_status 200
expect_body_contains "\"updatedBy\":null,\"updatedAt\":null,\"status\":\"planned\",\"statusUpdatedBy\":null,\"statusUpdatedAt\":null,\"announced\":true,\"announcedUpdatedBy\":\"${ADMIN_EMAIL}\",\"announcedUpdatedAt\":\"20"
json PUT "${SESSIONS}/${first}/announced" '{"announced":false}'
expect_status 200
expect_body_contains '"announced":false'

echo "  a session's notes are saved, with their line breaks, without counting as changing it"
json PUT "${SESSIONS}/${first}/notes" '{"notes":" Prévoir le modulaire.\r\nDeux micros. "}'
expect_status 200
expect_body_contains '"notes":"Prévoir le modulaire.\nDeux micros."'
expect_body_contains "\"notesUpdatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select notes = E'Prévoir le modulaire.\\nDeux micros.' and notes_updated_by = '${ADMIN_EMAIL}' and notes_updated_at is not null and updated_by is null from sessions where id = '${first}'")" = t ] \
    || fail "expected the notes to be saved, without changing who last changed the session"

echo "  a session is called by its own name, or else the one its type gives it, from its collective's name as it is then"
session_form POST "$SESSIONS" "$(session_json null 60 "\"type\":\"takeover\",\"takeover\":\"${ondes}\",\"name\":\"\"")"
expect_status 200
named="$(first_id)"
expect_body_contains "\"type\":\"takeover\",\"takeover\":{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"},\"application\":null,\"name\":\"\",\"title\":\"LES ONDES TAKEOVER\""
json PATCH "${COLLECTIVES}/${ondes}" '{"name":"Les Ondes Côtières"}'
expect_status 200
json GET "${SESSIONS}/${named}"
expect_body_contains '"name":"","title":"LES ONDES CÔTIÈRES TAKEOVER"'
expect_body_contains '"updatedBy":null,"updatedAt":null'
json PATCH "${COLLECTIVES}/${ondes}" '{"name":"Les Ondes"}'
expect_status 200
for type in guest-mixes:GUEST\ MIXES live-performance:LIVE\ PERFORMANCE synth-meetup:SYNTH\ MEETUPS; do
    json PATCH "${SESSIONS}/${named}" "$(session_json null 60 "\"type\":\"${type%%:*}\",\"name\":\"\"")"
    expect_status 200
    expect_body_contains "\"type\":\"${type%%:*}\",\"takeover\":null,\"application\":null,\"name\":\"\",\"title\":\"${type#*:}\""
done
json PATCH "${SESSIONS}/${named}" "$(session_json null 60 '"type":"other","name":"ATELIER DE DJing POUR FEMMES"')"
expect_status 200
expect_body_contains '"type":"other","takeover":null,"application":null,"name":"ATELIER DE DJing POUR FEMMES","title":"ATELIER DE DJing POUR FEMMES"'
json DELETE "${SESSIONS}/${named}"
expect_status 200

echo "  a session has its own description, or else the one its type gives it, with its line breaks, and none for other"
session_form POST "$SESSIONS" "$(session_json null 60 '"type":"synth-meetup","description":" \r\nUne  soirée.\r\n\r\nSPÉCIALE "')"
expect_status 200
described="$(first_id)"
expect_body_contains '"description":"Une  soirée.\n\nSPÉCIALE","effectiveDescription":"Une  soirée.\n\nSPÉCIALE"'
[ "$(sql "select description from sessions where id = '${described}'" | head -1)" = 'Une  soirée.' ] || fail "expected the description to be kept"
json PATCH "${SESSIONS}/${described}" "$(session_json null 60 '"type":"synth-meetup"')"
expect_body_contains '"description":"","effectiveDescription":"SYNTH MEETUPS\n\nRencontres hebdomadaires de création sonore et audiovisuelle'
json PATCH "${SESSIONS}/${described}" "$(session_json null 60 '"type":"other"')"
expect_body_contains '"description":"","effectiveDescription":"","hasFlyer":false'
json PATCH "${SESSIONS}/${described}" "$(session_json null 60 "\"description\":\"$(printf 'x%.0s' $(seq 1 5001))\"")"
expect_status 400
expect_body_contains '"error":"The description must be text, up to 5000 characters"'
json PATCH "${SESSIONS}/${described}" "$(session_json null 60 '"description":"Une\u0000soirée"')"
expect_status 400
expect_body_contains '"error":"Text can'"'"'t contain the NUL character"'

echo "  a session's flyer is checked, kept, served, replaced, removed, and deleted with it"
# put_flyer <curl args>... -- give a session a flyer, or replace its own.
put_flyer() { request --header "Cookie: ${cookie}" --request PUT "$@"; }
put_flyer --form "flyer=@${FILES}/flyer.pdf" "${SESSIONS}/${described}/flyer"
expect_status 400
expect_body_contains '"error":"The flyer must be a JPEG, PNG or WebP image"'
put_flyer --form "flyer=@${FILES}/cut.jpg" "${SESSIONS}/${described}/flyer"
expect_status 400
expect_body_contains '"error":"The flyer can'"'"'t be read: it'"'"'s damaged, or has more than 100 million pixels"'
session_form POST "$SESSIONS" "$(session_json null 60)" --form "flyer=@${FILES}/cut.jpg"
expect_status 400
expect_body_contains '"error":"The flyer can'"'"'t be read'
put_flyer --form-string submit=envoyer "${SESSIONS}/${described}/flyer"
expect_status 400
expect_body_contains '"error":"The request has no flyer"'
put_flyer --form "flyer=@${FILES}/flyer.png" "${SESSIONS}/${NOBODY}/flyer"
expect_status 404
[ "$(photos_on_disk sessions)" = 0 ] && [ "$(sizes_on_disk sessions)" = 0 ] || fail "expected no flyer on disk"
# A flyer is given on its own, which keeps the session's fields as they are, and changes the session.
sql "update sessions set updated_by = null where id = '${described}'" >/dev/null
put_flyer --form "flyer=@${FILES}/flyer.jpg" "${SESSIONS}/${described}/flyer"
expect_status 200
expect_body_contains '"start":null,"end":null,"durationMinutes":60,"type":"other"'
expect_body_contains '"hasFlyer":true'
expect_body_contains "\"updatedBy\":\"${ADMIN_EMAIL}\""
[ "$(photos_on_disk sessions)" = 1 ] && [ "$(sizes_on_disk sessions)" = 2 ] || fail "expected the session's flyer on disk, with its sizes"
request --header "Cookie: ${cookie}" "${SESSIONS}/${described}/flyer"
expect_status 200
expect_header Content-Type 'image/jpeg'
expect_header X-Content-Type-Options 'nosniff'
expect_header Cache-Control 'private, no-cache'
expect_header ETag '"[^"]+"'
# A browser that has the flyer gets a 304 without it, with the same ETag, compared as text rather than as a regex.
etag="$(header_value ETag)"
request --header "Cookie: ${cookie}" --header "If-None-Match: ${etag}" "${SESSIONS}/${described}/flyer"
expect_status 304
[ -z "$BODY" ] || fail "expected no flyer with the 304"
[ "$(header_value ETag)" = "$etag" ] || fail "expected the 304 to have the flyer's ETag"
curl --silent --header "Cookie: ${cookie}" --output "${FILES}/served" "${SESSIONS}/${described}/flyer"
cmp --silent "${FILES}/flyer.jpg" "${FILES}/served" || fail "expected the flyer as it was sent"
# A flyer sent with a session that isn't saved is deleted: one that would overlap the first session, or a takeover of a
# collective that doesn't exist.
session_form POST "$SESSIONS" "$(session_json '"2026-11-14T22:00-05:00"' 60)" --form "flyer=@${FILES}/flyer.png"
expect_status 409
session_form POST "$SESSIONS" "$(session_json null 60 "\"type\":\"takeover\",\"takeover\":\"${NOBODY}\"")" --form "flyer=@${FILES}/flyer.png"
expect_status 400
[ "$(photos_on_disk sessions)" = 1 ] || fail "expected the flyers of the sessions that weren't saved to be deleted"
# Changing its fields keeps its flyer.
json PATCH "${SESSIONS}/${described}" "$(session_json null 60)"
expect_status 200
expect_body_contains '"hasFlyer":true'
put_flyer --form "flyer=@${FILES}/flyer.png" "${SESSIONS}/${described}/flyer"
expect_status 200
[ "$(photos_on_disk sessions)" = 1 ] || fail "expected the replaced flyer to be deleted"
request --header "Cookie: ${cookie}" "${SESSIONS}/${described}/flyer"
expect_header Content-Type 'image/png'
json DELETE "${SESSIONS}/${described}/flyer"
expect_status 200
expect_body_contains '"name":"HAUTE RIVE TAKEOVER"'
expect_body_contains '"hasFlyer":false'
[ "$(photos_on_disk sessions)" = 0 ] && [ "$(sizes_on_disk sessions)" = 0 ] || fail "expected the removed flyer to be deleted, with its sizes"
request --header "Cookie: ${cookie}" "${SESSIONS}/${described}/flyer"
expect_status 404
expect_body_contains '"error":"This session has no flyer"'
json DELETE "${SESSIONS}/${described}/flyer"
expect_status 200
json DELETE "${SESSIONS}/${NOBODY}/flyer"
expect_status 404
put_flyer --form "flyer=@${FILES}/flyer.jpg" "${SESSIONS}/${described}/flyer"
expect_status 200
json DELETE "${SESSIONS}/${described}"
expect_status 200
[ "$(photos_on_disk sessions)" = 0 ] && [ "$(sizes_on_disk sessions)" = 0 ] || fail "expected the deleted session's flyer to be deleted, with its sizes"

echo "  only takeovers have a collective, and they need one, a session of type other needs a name, and nothing is saved otherwise"
for fields in '"type":"takeovers"' '"type":"takeover"' "\"takeover\":\"${ondes}\"" "\"type\":\"other\",\"takeover\":\"${ondes}\"" '"type":"other","name":" "'; do
    session_form POST "$SESSIONS" "$(session_json '"2027-01-01T16:00-05:00"' 60 "$fields")"
    expect_status 400
done
session_form POST "$SESSIONS" "$(session_json '"2027-01-01T16:00-05:00"' 60 '"type":"takeover"')"
expect_body_contains '"error":"A takeover has a collective"'
session_form POST "$SESSIONS" "$(session_json '"2027-01-01T16:00-05:00"' 60 "\"takeover\":\"${ondes}\"")"
expect_body_contains '"error":"Only a takeover has a collective"'
session_form POST "$SESSIONS" "$(session_json '"2027-01-01T16:00-05:00"' 60 '"type":"other","name":""')"
expect_body_contains '"error":"A session of type other has a name"'

echo "  a takeover has to be a collective that exists, and nothing is saved otherwise"
for takeover in "$NOBODY" not-a-uuid "$ana"; do
    session_form POST "$SESSIONS" "$(session_json '"2027-01-01T16:00-05:00"' 60 "\"type\":\"takeover\",\"takeover\":\"${takeover}\"")"
    expect_status 400
    expect_body_contains '"error":"No such collective"'
done
json GET "$SESSIONS"
[ "$(session_ids)" = "${first} " ] || { _show_body; fail "expected only the first session"; }

echo "  sessions can't overlap, when they're added or changed, but one can start when another ends, and the 409 names the other"
session_form POST "$SESSIONS" "$(session_json '"2026-11-15T00:00-05:00"' 60)"
expect_conflict 'Another session overlaps this one' "$first"
session_form POST "$SESSIONS" "$(session_json '"2026-11-15T01:00-05:00"' 60)"
expect_status 200
next="$(first_id)"
json PATCH "${SESSIONS}/${next}" "$(session_json '"2026-11-15T00:30-05:00"' 60)"
expect_conflict 'Another session overlaps this one' "$first"
json GET "${SESSIONS}/${next}"
expect_body_contains '"start":"2026-11-15T01:00:00-05:00","end":"2026-11-15T02:00:00-05:00"'
# Changing its duration alone, the session it would be, with its start, is checked.
json PATCH "${SESSIONS}/${first}" '{"durationMinutes":300}'
expect_conflict 'Another session overlaps this one' "$next"

echo "  a session's fields are taken as JSON in their own part, which can't have other fields, unlike the request"
session_form POST "$SESSIONS" "$(session_json null 60 '"title":"X"')"
expect_status 400
expect_body_contains '"error":"Unknown field: `title`"'
session_form POST "$SESSIONS" "$(session_json null 60)" --form-string 'submit=enregistrer'
expect_status 200
json DELETE "${SESSIONS}/$(first_id)"
expect_status 200
json PATCH "${SESSIONS}/${next}" "$(session_json '"2026-11-15T01:00-05:00"' 60 '"title":"X"')"
expect_status 400
expect_body_contains '"error":"Unknown field: `title`"'

echo "  a session lasts the minutes that actually pass, for the database too, e.g. the night the clocks go back"
# From midnight, for 4 hours: the clocks then say 3:00, an hour behind.
session_form POST "$SESSIONS" "$(session_json '"2026-11-01T00:00-04:00"' 240)"
expect_status 200
night="$(first_id)"
expect_body_contains '"start":"2026-11-01T00:00:00-04:00","end":"2026-11-01T03:00:00-05:00"'
session_form POST "$SESSIONS" "$(session_json '"2026-11-01T02:59-05:00"' 60)"
expect_conflict 'Another session overlaps this one' "$night"
session_form POST "$SESSIONS" "$(session_json '"2026-11-01T03:00-05:00"' 60)"
expect_status 200
dawn="$(first_id)"
for session in "$night" "$dawn"; do
    json DELETE "${SESSIONS}/${session}"
    expect_status 200
done

echo "  sessions without a start don't overlap anything, until they're given one"
session_form POST "$SESSIONS" "$(session_json null 240 "\"type\":\"takeover\",\"takeover\":\"${ondes}\"")"
expect_status 200
canned="$(first_id)"
expect_body_contains '"start":null,"end":null,"durationMinutes":240'
session_form POST "$SESSIONS" "$(session_json '""' 240)"
expect_status 200
other_canned="$(first_id)"
expect_body_contains '"start":null,"end":null'
json PATCH "${SESSIONS}/${canned}" "$(session_json '"2026-11-14T20:00-05:00"' 240 "\"type\":\"takeover\",\"takeover\":\"${ondes}\"")"
expect_conflict 'Another session overlaps this one' "$first"
json GET "${SESSIONS}/${canned}"
expect_body_contains '"start":null'

echo "  a set is added to a session, as planned, with its performers in order, and its duration, but no times"
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$brume" "$ana")" 60 \
    '"performanceTypes":["live-performance","dj","dj"],"otherPerformanceType":" Synthé \n modulaire ","genres":["ambient","techno","ambient"],"youtubeVideo":"https://youtu.be/dQw4w9WgXcQ?si=x","tracklist":[" Brume -\n Brouillard ","","ID - ID","ID - ID"]')"
expect_status 200
opening="$(last_set)"
expect_body_contains "\"id\":\"${first}\",\"start\":\"2026-11-14T21:00:00-05:00\""
expect_body_contains "{\"id\":\"${opening}\",\"performers\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}]"
expect_body_contains "{\"id\":\"${opening}\",\"performers\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}],\"durationMinutes\":60,\"performanceTypes\""
expect_body_contains '"performanceTypes":["dj","live-performance"],"otherPerformanceType":"Synthé modulaire","genres":["ambient","techno"],"soundcloudTrack":null'
# Without a cover: the stand-in for YouTube only has the thumbnails of its own videos.
expect_body_contains '"youtubeVideo":{"id":"dQw4w9WgXcQ","url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ"},"youtubeVideoOffsetMs":0,"youtubeBroadcast":null,"cover":null'
expect_body_contains "\"createdBy\":\"${ADMIN_EMAIL}\",\"updatedBy\":null,\"updatedAt\":null,\"status\":\"planned\""
expect_body_contains '"tracklist":["Brume - Brouillard","ID - ID","ID - ID"]'

echo "  performers have to be artists who exist, a set's session has to exist, and nothing is saved otherwise"
for performer in "$NOBODY" not-a-uuid "$ondes"; do
    json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$brume" "$performer")" 60)"
    expect_status 400
    expect_body_contains '"error":"No such artist"'
done
for session in "$NOBODY" not-a-uuid; do
    json POST "${SESSIONS}/${session}/sets" "$(set_json "$(performers "$ana")" 60)"
    expect_status 404
    expect_body_contains '"error":"No such session"'
done
json GET "${SESSIONS}/${first}"
[ "$(set_ids)" = "${opening} " ] || { _show_body; fail "expected only the opening set"; }

echo "  a session's sets don't have to add up to no more than the session, and a set's duration can be unknown"
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" 240)"
expect_status 200
whenever="$(last_set)"
expect_duration "$whenever" 240
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" null)"
expect_status 200
unplaced="$(last_set)"
expect_body_contains "{\"id\":\"${unplaced}\",\"performers\":[{\"id\":\"${ana}\",\"name\":\"Ana\"}],\"durationMinutes\":null,"
# Nothing gives a set's times.
if printf '%s' "$BODY" | grep -q -E '"offsetMinutes"|"overlappingSets"|"fitsInSession"|"durationMinutes":[^,]*,"start"'; then _show_body; fail "expected sets without times"; fi

echo "  a session's sets are in the order they're added, which moving one changes, the others keeping their order"
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" 60)"
expect_status 200
second="$(last_set)"
[ "$(set_ids)" = "${opening} ${whenever} ${unplaced} ${second} " ] || { _show_body; fail "expected the sets in the order they were added"; }
json PUT "${SETS}/${second}/position" '{"position":1}'
expect_status 200
[ "$(set_ids)" = "${opening} ${second} ${whenever} ${unplaced} " ] || { _show_body; fail "expected the set moved second"; }
# Past the last, even past what the database's integers hold, it goes last.
json PUT "${SETS}/${whenever}/position" '{"position":9007199254740991}'
expect_status 200
[ "$(set_ids)" = "${opening} ${second} ${unplaced} ${whenever} " ] || { _show_body; fail "expected the set moved last"; }
for body in '{"position":-1}' '{"position":1.5}' '{"position":100000000000000000000}' '{"position":"1"}' '{"position":null}' '{}' '{"position":0,"id":"x"}'; do
    json PUT "${SETS}/${whenever}/position" "$body"
    expect_status 400
done
for set in "$NOBODY" not-a-uuid; do
    json PUT "${SETS}/${set}/position" '{"position":0}'
    expect_status 404
    expect_body_contains '"error":"No such set"'
done
[ "$(sql "select count(*) from sets where session_id = '${first}' and updated_by is not null")" = 0 ] || fail "expected moving sets not to count as changing them"
[ "$(sql "select string_agg(position::text, ' ' order by position) from sets where session_id = '${first}'")" = "0 1 2 3" ] \
    || fail "expected the sets' positions to be 0 to 3"

echo "  but the sets of two sessions each have their own order"
json POST "${SESSIONS}/${next}/sets" "$(set_json "$(performers "$brume")" 60)"
expect_status 200
later="$(last_set)"
[ "$(set_ids)" = "${later} " ] || { _show_body; fail "expected the other session's set alone"; }
json PUT "${SETS}/${opening}/status" '{"status":"done"}'
expect_status 200

echo "  a session can be shortened so that its sets add up to more than it, a cancelled set keeping its place"
json PUT "${SETS}/${second}/status" '{"status":"cancelled"}'
expect_status 200
json PATCH "${SESSIONS}/${first}" "$(session_json '"2026-11-14T21:00-05:00"' 119 "\"type\":\"takeover\",\"takeover\":\"${ondes}\"")"
expect_status 200
expect_body_contains '"durationMinutes":119'
[ "$(set_ids)" = "${opening} ${second} ${unplaced} ${whenever} " ] || { _show_body; fail "expected the sets in their order"; }
json PUT "${SETS}/${second}/status" '{"status":"planned"}'
expect_status 200
json DELETE "${SETS}/${whenever}"
expect_status 200

echo "  moving a session leaves its sets as they are, which doesn't count as changing them, and so does taking its start away"
json PATCH "${SESSIONS}/${first}" "$(session_json '"2026-11-21T21:00-05:00"' 120 "\"type\":\"takeover\",\"takeover\":\"${ondes}\",\"raEvent\":\"6683745\"")"
expect_status 200
expect_body_contains "\"start\":\"2026-11-21T21:00:00-05:00\",\"end\":\"2026-11-21T23:00:00-05:00\",\"durationMinutes\":120"
expect_body_contains "{\"id\":\"${second}\",\"performers\":[{\"id\":\"${ana}\",\"name\":\"Ana\"}],\"durationMinutes\":60,"
expect_body_contains "\"updatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select count(*) from sets where session_id = '${first}' and updated_by is not null")" = 0 ] || fail "expected the sets not to be changed"

echo "  a set is made a staff pick, or not, only with its own endpoint, which says who did, without counting as changing it"
# Which takes a track too, besides its video.
sql "update sets set soundcloud_track_id = '41', soundcloud_track_url = 'https://soundcloud.com/parkingdotradio/opening' where id = '${opening}'" >/dev/null
json PUT "${SETS}/${opening}/staff-pick" '{"staffPick":true}'
expect_status 200
expect_body_contains "\"staffPick\":true,\"staffPickUpdatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select staff_pick and staff_pick_updated_by = '${ADMIN_EMAIL}' and staff_pick_updated_at is not null and updated_by is null from sets where id = '${opening}'")" = t ] \
    || fail "expected the set to be a staff pick, without changing who last changed it"
json GET "${SETS}?staffPick=true"
expect_status 200
[ "$(set_ids)" = "${opening} " ] || { _show_body; fail "expected only the staff pick"; }
json PATCH "${SETS}/${opening}" '{"staffPick":false}'
expect_status 400
expect_body_contains '"error":"Unknown field: `staffPick`"'
json PUT "${SETS}/${opening}/staff-pick" '{"staffPick":false}'
expect_status 200
[ "$(sql "select staff_pick from sets where id = '${opening}'")" = f ] || fail "expected the set not to be a staff pick anymore"
echo "  likewise, a set is unlisted, or listed again, only with its own endpoint"
json PUT "${SETS}/${opening}/unlisted" '{"unlisted":true}'
expect_status 200
expect_body_contains "\"unlisted\":true,\"unlistedUpdatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select unlisted and unlisted_updated_by = '${ADMIN_EMAIL}' and unlisted_updated_at is not null and updated_by is null from sets where id = '${opening}'")" = t ] \
    || fail "expected the set to be unlisted, without changing who last changed it"
json GET "${SETS}?unlisted=true"
expect_status 200
[ "$(set_ids)" = "${opening} " ] || { _show_body; fail "expected only the unlisted set"; }
json PATCH "${SETS}/${opening}" '{"unlisted":false}'
expect_status 400
expect_body_contains '"error":"Unknown field: `unlisted`"'
json PUT "${SETS}/${opening}/unlisted" '{"unlisted":false}'
expect_status 200
[ "$(sql "select unlisted from sets where id = '${opening}'")" = f ] || fail "expected the set to be listed again"
json PATCH "${SESSIONS}/${first}" "$(session_json null 120 "\"type\":\"takeover\",\"takeover\":\"${ondes}\",\"raEvent\":\"6683745\"")"
expect_status 200
[ "$(set_ids)" = "${opening} ${second} ${unplaced} " ] || { _show_body; fail "expected the sets in their order"; }
json PATCH "${SESSIONS}/${first}" "$(session_json '"2026-11-14T21:00-05:00"' 240 "\"type\":\"takeover\",\"takeover\":\"${ondes}\",\"raEvent\":\"6683745\"")"
expect_status 200

echo "  cancelling a session cancels its sets, done ones included, but not the other way around"
json PUT "${SESSIONS}/${first}/status" '{"status":"cancelled"}'
expect_status 200
expect_body_contains "\"status\":\"cancelled\",\"statusUpdatedBy\":\"${ADMIN_EMAIL}\""
[ "$(sql "select count(*) from sets where session_id = '${first}' and (status <> 'cancelled' or status_updated_by <> '${ADMIN_EMAIL}' or updated_by is not null)")" = 0 ] \
    || fail "expected every set of the session to be cancelled, as the team member, without being changed"
echo "  and while it's cancelled, its sets can be changed, but not un-cancelled, and none can be added"
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" 60)"
expect_conflict 'This session is cancelled' "$first"
json PUT "${SETS}/${second}/status" '{"status":"planned"}'
expect_conflict 'This session is cancelled' "$first"
json PUT "${SETS}/${second}/status" '{"status":"cancelled"}'
expect_status 200
json PATCH "${SETS}/${second}" "$(set_json "$(performers "$ana" "$brume")" 60)"
expect_status 200
echo "  un-cancelling a session leaves its sets cancelled, to be un-cancelled one by one"
json PUT "${SESSIONS}/${first}/status" '{"status":"planned"}'
expect_status 200
[ "$(sql "select count(*) from sets where session_id = '${first}' and status <> 'cancelled'")" = 0 ] || fail "expected the sets to stay cancelled"
for set in "$opening" "$second"; do
    json PUT "${SETS}/${set}/status" '{"status":"planned"}'
    expect_status 200
done

echo "  a session can't be un-cancelled when it would overlap another one"
json PUT "${SESSIONS}/${next}/status" '{"status":"cancelled"}'
expect_status 200
session_form POST "$SESSIONS" "$(session_json '"2026-11-15T01:30-05:00"' 60)"
expect_status 200
replacement="$(first_id)"
json PUT "${SESSIONS}/${next}/status" '{"status":"planned"}'
expect_conflict 'Another session overlaps this one' "$replacement"
json GET "${SESSIONS}/${next}"
expect_body_contains '"status":"cancelled"'

echo "  sessions without a start come first, the most recently added first, then the others, the most recent first"
json GET "$SESSIONS"
[ "$(session_ids)" = "${other_canned} ${canned} ${replacement} ${next} ${first} " ] || { _show_body; fail "expected the sessions in order"; }

echo "  sessions are listed by the artists who played their sets, with all of their sets, and by takeover"
json GET "${SESSIONS}?artist=${brume}"
[ "$(session_ids)" = "${next} ${first} " ] || { _show_body; fail "expected the sessions where Brume played"; }
json GET "${SESSIONS}?artist=${ana}"
[ "$(session_ids)" = "${first} " ] || { _show_body; fail "expected the session where Ana played"; }
[ "$(set_ids)" = "${opening} ${second} ${unplaced} " ] || { _show_body; fail "expected every set of the session"; }
json GET "${SESSIONS}?takeover=${ondes}"
[ "$(session_ids)" = "${canned} ${first} " ] || { _show_body; fail "expected Les Ondes' takeovers"; }
for query in "artist=${NOBODY}" artist=not-a-uuid "artist=${ondes}" "takeover=${brume}" "takeover=${NOBODY}" takeover=not-a-uuid; do
    json GET "${SESSIONS}?${query}"
    expect_status 200
    expect_body_contains '"sessions":[]'
done
for query in "artist=${ana}&artist=${brume}" "takeover=${ondes}&takeover=${ondes}" "artist=${ana}&takeover=${ondes}"; do
    json GET "${SESSIONS}?${query}"
    expect_status 400
done

echo "  sets are listed on their own, with a few of their session's fields, its assignees included, in its order, by artist and status, and read one by one"
json GET "${SETS}?artist=${ana}&status=planned&status=done&status=cancelled"
expect_status 200
expect_body_contains '"total":3,"sets":['
[ "$(set_ids)" = "${opening} ${second} ${unplaced} " ] || { _show_body; fail "expected Ana's sets, in their order"; }
expect_body_contains "\"session\":{\"id\":\"${first}\","
json GET "${SETS}?artist=${NOBODY}"
expect_status 200
expect_body '^\{"ok":true,"total":0,"sets":\[\]\}$'
for query in status=maybe genre=nope recorded=yes "artist=${ana}&artist=${brume}"; do
    json GET "${SETS}?${query}"
    expect_status 400
done
json GET "${SETS}/${opening}"
expect_status 200
expect_body "^\\{\"ok\":true,\"set\":\\{\"id\":\"${opening}\","
expect_body_contains "\"session\":{\"id\":\"${first}\","
# With its session's assignees, which it has none of: the set itself has no such field.
expect_body_contains '"assignees":[]'
for set in "$NOBODY" not-a-uuid; do
    json GET "${SETS}/${set}"
    expect_status 404
    expect_body_contains '"error":"No such set"'
done

echo "  sessions are listed by when they start, from \`from\`, included, to \`to\`, excluded, by artist and by takeover too"
# A week when the clocks go back, from Monday at midnight, before, to the next Monday at midnight, after.
week=(2026-10-26T00:00-04:00 2026-11-02T00:00-05:00)
dated=()
for start in "${week[0]}" 2026-10-31T21:00-04:00 "${week[1]}"; do
    session_form POST "$SESSIONS" "$(session_json "\"${start}\"" 60)"
    expect_status 200
    dated+=("$(first_id)")
done
json GET "${SESSIONS}?from=${week[0]}&to=${week[1]}"
expect_body_contains '"total":2,"sessions":['
[ "$(session_ids)" = "${dated[1]} ${dated[0]} " ] || { _show_body; fail "expected the sessions of the week"; }
json GET "${SESSIONS}?from=2026-10-26T01:00-04:00&to=2026-11-02T00:01-05:00"
[ "$(session_ids)" = "${dated[2]} ${dated[1]} " ] || { _show_body; fail "expected the sessions from an hour later"; }
json GET "${SESSIONS}?to=2026-11-14T21:00-05:00"
[ "$(session_ids)" = "${dated[2]} ${dated[1]} ${dated[0]} " ] || { _show_body; fail "expected the sessions before the first one"; }
json GET "${SESSIONS}?from=2026-11-14T21:00-05:00"
expect_body_contains '"total":3,"sessions":['
[ "$(session_ids)" = "${replacement} ${next} ${first} " ] || { _show_body; fail "expected the sessions from the first one on"; }
json GET "${SESSIONS}?takeover=${ondes}&from=2026-11-01T00:00-04:00"
[ "$(session_ids)" = "${first} " ] || { _show_body; fail "expected Les Ondes' takeovers with a start"; }
json GET "${SESSIONS}?artist=${brume}&to=2026-11-15T01:00-05:00"
[ "$(session_ids)" = "${first} " ] || { _show_body; fail "expected the sessions where Brume played, before the next one"; }
for query in "from=${week[1]}&to=${week[0]}" "from=${week[0]}&to=${week[0]}" from= from=2026-10-26 to=1999-12-31T18:59-05:00; do
    json GET "${SESSIONS}?${query}"
    expect_status 400
done

echo "  instants are sent in Québec time, with Québec's offset then"
# Midnight on Monday, October 26 is -04:00, and the same instant in UTC, or with -05:00, is another instant, refused all
# the same. So is 2:30 on March 14, 2027, which the clocks skip.
for query in from=2026-10-26T04:00Z from=2026-10-26T05:00%2B01:00 from=2026-10-26T00:00-05:00 to=2027-03-14T02:30-05:00; do
    json GET "${SESSIONS}?${query}"
    expect_status 400
    expect_body_contains 'must be a single date and time in Québec time, with the offset from UTC in effect then (-05:00, or -04:00 from the second Sunday of March at 2:00 to the first Sunday of November at 2:00)'
done
for start in '"2026-11-14T21:00Z"' '"2026-11-14T21:00-04:00"' '"2027-03-14T02:30-04:00"'; do
    session_form POST "$SESSIONS" "$(session_json "$start" 60)"
    expect_status 400
    expect_body_contains '"error":"The start must be a date and time in Québec time, with the offset from UTC in effect then'
done
for session in "${dated[@]}"; do
    json DELETE "${SESSIONS}/${session}"
    expect_status 200
done

echo "  a video belongs to at most one set, and the 409 names it and its session"
json POST "${SESSIONS}/${replacement}/sets" "$(set_json "$(performers "$ana")" null '"youtubeVideo":"dQw4w9WgXcQ"')"
expect_conflict "This YouTube video is another set's" "$first" "$opening"

echo "  where a set's track starts in its video is kept, either way, up to a day, and is 0 without a video"
json PATCH "${SETS}/${later}" '{"youtubeVideoOffsetMs":-4500}'
expect_status 400
expect_body_contains '"error":"A set without a video has a video offset of 0"'
# One of the stand-in's videos, whose thumbnail it has, which is then the set's cover.
json PATCH "${SETS}/${later}" '{"youtubeVideo":"fKOHZ10XrIQ","youtubeVideoOffsetMs":-4500}'
expect_status 200
expect_body_contains '"youtubeVideoOffsetMs":-4500,"youtubeBroadcast":null,"cover":"https://i.ytimg.com/vi/fKOHZ10XrIQ/maxresdefault.jpg"'
json PATCH "${SETS}/${later}" '{"youtubeVideoOffsetMs":86400001}'
expect_status 400
[ "$(sql "select youtube_video_offset_ms from sets where id = '${later}'")" = -4500 ] || fail "expected the set to keep its video offset"
json PATCH "${SETS}/${later}" '{"youtubeVideo":null}'
expect_status 200
[ "$(sql "select youtube_video_offset_ms from sets where id = '${later}'")" = 0 ] || fail "expected removing the video to reset its offset"

echo "  a SoundCloud link has to be on soundcloud.com, and can't be resolved until the SoundCloud app's credentials are entered"
# Which other checks may have entered (e.g. 033-rotation.sh).
sql "delete from soundcloud_credentials" >/dev/null
json PATCH "${SETS}/${later}" "$(set_json "$(performers "$brume")" 60 '"soundcloudTrack":"https://on.soundcloud.com/AbCdE"')"
expect_status 400
expect_body_contains 'must be a link to it on soundcloud.com'
json PATCH "${SETS}/${later}" "$(set_json "$(performers "$brume")" 60 '"soundcloudTrack":"https://soundcloud.com/parkingdotradio/3tons"')"
expect_status 409
expect_body_contains '"error":"The credentials of the SoundCloud app have not been entered yet","session":null,"set":null'

echo "  but a set's own track isn't resolved again, so the set can be changed without SoundCloud"
sql "update sets set soundcloud_track_id = '42', soundcloud_track_url = 'https://soundcloud.com/parkingdotradio/3tons' where id = '${later}'" >/dev/null
json PATCH "${SETS}/${later}" "$(set_json "$(performers "$brume" "$ana")" 60 '"soundcloudTrack":"https://soundcloud.com/parkingdotradio/3tons?si=abc"')"
expect_status 200
expect_body_contains '"soundcloudTrack":{"id":"42","url":"https://soundcloud.com/parkingdotradio/3tons"}'
expect_body_contains "{\"id\":\"${later}\",\"performers\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}]"
expect_body_contains "\"updatedBy\":\"${ADMIN_EMAIL}\""

echo "  a track belongs to at most one set, which the database checks"
status=0
sql "update sets set soundcloud_track_id = '42', soundcloud_track_url = 'https://soundcloud.com/parkingdotradio/3tons' where id = '${second}'" \
    >"${FILES}/refused" 2>&1 || status=$?
[ "$status" != 0 ] || fail "expected the database to refuse a track in two sets"
grep -q sets_soundcloud_track_id_idx "${FILES}/refused" || fail "expected sets_soundcloud_track_id_idx to refuse it, but got: $(cat "${FILES}/refused")"

echo "  and the 409 names the other set and its session"
# These tests can't resolve tracks, so the set's own track becomes another set's while the set is saved: the set is read,
# with its track, then waits for the sessions' lock, while another transaction gives that track to the later set.
sql "update sets set soundcloud_track_id = '43', soundcloud_track_url = 'https://soundcloud.com/parkingdotradio/b2b' where id = '${second}'" >/dev/null
hold_sessions_lock "update sets set soundcloud_track_id = '44' where id = '${second}'; update sets set soundcloud_track_id = '43' where id = '${later}';"
send_in_background PATCH "${SETS}/${second}" "$(set_json "$(performers "$ana")" 60 '"soundcloudTrack":"https://soundcloud.com/parkingdotradio/b2b"')"
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_conflict "This SoundCloud track is another set's" "$next" "$later"
sql "update sets set soundcloud_track_id = null, soundcloud_track_url = null where id = '${second}'" >/dev/null

echo "  two overlapping sessions sent at the same time wait for each other, and the second is refused, naming the first"
# Both wait for the sessions' lock, which another transaction holds, and then take it one at a time. Without it, both
# could insert into the exclusion constraint's index, then wait for each other, which Postgres would end as a deadlock:
# a 500 rather than a 409.
hold_sessions_lock ""
for start in 2027-02-01T16:00-05:00 2027-02-01T16:30-05:00; do
    send_in_background POST "$SESSIONS" "$(session_json "\"${start}\"" 60)" "$start"
done
wait_for_sessions_lock 2
release_sessions_lock
wait
statuses="$(for file in "${FILES}"/status-*; do cat "$file"; echo; done | sort | tr '\n' ' ')"
[ "$statuses" = "200 409 " ] || fail "expected one session to be added and the other refused, got: ${statuses}"
for start in 2027-02-01T16:00-05:00 2027-02-01T16:30-05:00; do
    STATUS="$(cat "${FILES}/status-${start}")"
    BODY="$(cat "${FILES}/body-${start}")"
    if [ "$STATUS" = 200 ]; then added="$(first_id)"; else refused="$BODY"; fi
done
STATUS=409
BODY="$refused"
expect_conflict 'Another session overlaps this one' "$added"
json DELETE "${SESSIONS}/${added}"
expect_status 200

echo "  a session is added with its sets, in order, or with none of them, the error saying which set and what's in the way"
sessions_before="$(sql "select count(*) from sessions")"
sets_before="$(sql "select count(*) from sets")"
session_form POST "$SESSIONS" "$(session_json null 120 "\"sets\":[$(set_json "$(performers "$ana")" 60 '"youtubeVideo":"iNtEgRaTeD1"'),$(set_json "$(performers "00000000-0000-4000-8000-000000000000")" 60)]")"
expect_status 400
expect_body '^\{"ok":false,"error":"No such artist","setIndex":1\}$'
session_form POST "$SESSIONS" "$(session_json null 120 "\"sets\":[$(set_json "$(performers "$ana")" 60 '"youtubeVideo":"iNtEgRaTeD1"'),$(set_json "$(performers "$brume")" 60 '"youtubeVideo":"https://youtu.be/iNtEgRaTeD1"')]")"
expect_status 409
expect_body '^\{"ok":false,"error":"This YouTube video is another set'"'"'s","session":null,"set":null,"setIndex":1,"otherSetIndex":0\}$'
[ "$(sql "select count(*) from sessions")" = "$sessions_before" ] && [ "$(sql "select count(*) from sets")" = "$sets_before" ] \
    || fail "expected nothing to be saved of a session whose sets can't all be added"
# Given to another set while the request waits for the sessions' lock.
hold_sessions_lock "update sets set youtube_video_id = 'iNtEgRaTeD1' where id = '${opening}';"
send_in_background POST "$SESSIONS" "$(session_json null 120 "\"sets\":[$(set_json "$(performers "$ana")" null),$(set_json "$(performers "$brume")" 60 '"youtubeVideo":"iNtEgRaTeD1"')]")"
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_conflict "This YouTube video is another set's" "$first" "$opening"
expect_body '"setIndex":1\}$'
sql "update sets set youtube_video_id = 'dQw4w9WgXcQ' where id = '${opening}'" >/dev/null
session_form POST "$SESSIONS" "$(session_json null 120 "\"sets\":[$(set_json "$(performers "$brume")" 60),$(set_json "$(performers "$ana")" 60 '"youtubeVideo":"iNtEgRaTeD1"')]")"
expect_status 200
added="$(first_id)"
# In the order they were sent.
expect_body "\"sets\":\\[\\{\"id\":\"[^\"]*\",\"performers\":\\[\\{\"id\":\"${brume}\""
expect_body_contains "\"performers\":[{\"id\":\"${ana}\",\"name\":\"Ana\"}]"
json DELETE "${SESSIONS}/${added}"
expect_status 200

echo "  a set added to a session, or un-cancelled, while another transaction cancels the session, waits for it, and is refused"
# Only because of the sessions' lock: neither request locks the session's row, which they only read, so without it, they
# would read the session before it's cancelled, and succeed.
hold_sessions_lock "update sessions set status = 'cancelled' where id = '${next}' or id = '${replacement}'; update sets set status = 'cancelled' where session_id = '${replacement}';"
send_in_background POST "${SESSIONS}/${replacement}/sets" "$(set_json "$(performers "$ana")" 30)"
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_conflict 'This session is cancelled' "$replacement"
json POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" null)"
expect_status 200
spare="$(last_set)"
json PUT "${SETS}/${spare}/status" '{"status":"cancelled"}'
expect_status 200
hold_sessions_lock "update sessions set status = 'cancelled' where id = '${first}'; update sets set status = 'cancelled' where session_id = '${first}';"
send_in_background PUT "${SETS}/${spare}/status" '{"status":"planned"}'
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_conflict 'This session is cancelled' "$first"

echo "  marking a session done marks its planned sets done, as the same team member, at the same time, but not its cancelled ones"
json PUT "${SESSIONS}/${first}/status" '{"status":"planned"}'
expect_status 200
for set in "$opening" "$second"; do
    json PUT "${SETS}/${set}/status" '{"status":"planned"}'
    expect_status 200
done
json PUT "${SESSIONS}/${first}/status" '{"status":"done"}'
expect_status 200
[ "$(sql "select string_agg(sets.status || ' ' || (sets.status_updated_by = '${ADMIN_EMAIL}' and sets.status_updated_at = sessions.status_updated_at)::text, ', ' order by sets.position)
    from sets join sessions on sessions.id = sets.session_id where sessions.id = '${first}'")" = "done true, done true, cancelled false, cancelled false" ] \
    || fail "expected the planned sets to be marked done with the session, and the cancelled ones to stay cancelled"

echo "  a set added while another transaction shortens its session waits for it, and comes after its other sets"
# Only because of the sessions' lock too.
hold_sessions_lock "update sessions set duration_minutes = 150 where id = '${first}';"
send_in_background POST "${SESSIONS}/${first}/sets" "$(set_json "$(performers "$ana")" 60)"
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_status 200
expect_body_contains '"durationMinutes":150'
[[ "$(set_ids)" == *" $(last_set) " ]] || { _show_body; fail "expected the set added last"; }
echo "  which makes the session, which was done, planned again, and done again once that set is deleted"
[ "$(sql "select status || ' ' || status_updated_by from sessions where id = '${first}'")" = "planned ${ADMIN_EMAIL}" ] \
    || fail "expected the session to be planned again, as the team member who added the set"
[ "$(sql "select status_updated_at = (select created_at from sets where id = '$(last_set)') from sessions where id = '${first}'")" = t ] \
    || fail "expected the session to be planned again when the set was added"
json DELETE "${SETS}/$(last_set)"
expect_status 200
[ "$(sql "select status from sessions where id = '${first}'")" = done ] || fail "expected the session to be done again"

echo "  sets moved, added and deleted at the same time wait for each other, and stay in an order"
session_form POST "$SESSIONS" "$(session_json null 120 "\"sets\":[$(set_json "$(performers "$ana")" 30),$(set_json "$(performers "$brume")" 30),$(set_json "$(performers "$ana")" 30)]")"
expect_status 200
shuffled="$(first_id)"
read -r -a shuffled_sets <<< "$(set_ids)"
hold_sessions_lock ""
send_in_background PUT "${SETS}/${shuffled_sets[0]}/position" '{"position":2}' move-last
send_in_background PUT "${SETS}/${shuffled_sets[2]}/position" '{"position":0}' move-first
send_in_background POST "${SESSIONS}/${shuffled}/sets" "$(set_json "$(performers "$brume")" 30)" add
delete_in_background "${SETS}/${shuffled_sets[1]}" delete
wait_for_sessions_lock 4
release_sessions_lock
wait
for name in status-move-last status-move-first status-add delete; do
    [ "$(cat "${FILES}/${name}")" = 200 ] || fail "expected ${name} to succeed, got $(cat "${FILES}/${name}")"
done
[ "$(sql "select string_agg(position::text, ' ' order by position) from sets where session_id = '${shuffled}'")" = "0 1 2" ] \
    || fail "expected the session's sets to be at 0 to 2"
json DELETE "${SESSIONS}/${shuffled}"
expect_status 200

echo "  a set is moved to another session, after its sets, those of the one it leaves keeping their order, which counts as changing it"
session_form POST "$SESSIONS" "$(session_json null 240 "\"sets\":[$(set_json "$(performers "$ana")" 30),$(set_json "$(performers "$brume")" 30),$(set_json "$(performers "$ana")" 30)]")"
expect_status 200
leaving="$(first_id)"
read -r -a leaving_sets <<< "$(set_ids)"
session_form POST "$SESSIONS" "$(session_json null 240 "\"sets\":[$(set_json "$(performers "$brume")" 30)]")"
expect_status 200
joined="$(first_id)"
joined_set="$(set_ids)"
json PUT "${SETS}/${leaving_sets[1]}/session" "{\"session\":\"${joined}\"}"
expect_status 200
expect_body_contains "{\"ok\":true,\"session\":{\"id\":\"${joined}\","
expect_body_contains "\"previousSession\":{\"id\":\"${leaving}\","
# sets_in <session> -- the ids of the session's sets, in order, with their positions, as the database keeps them.
sets_in() {
    sql "select string_agg(id || ' ' || position, ', ' order by position) from sets where session_id = '$1'"
}
[ "$(sets_in "$joined")" = "${joined_set% } 0, ${leaving_sets[1]} 1" ] || fail "expected the set moved after the other session's set"
[ "$(sets_in "$leaving")" = "${leaving_sets[0]} 0, ${leaving_sets[2]} 1" ] || fail "expected the session it left to keep its other sets in order"
[ "$(sql "select string_agg(id::text, ' ') from sets where updated_by = '${ADMIN_EMAIL}' and session_id in ('${leaving}', '${joined}')")" = "${leaving_sets[1]}" ] \
    || fail "expected moving the set to count as changing it, and only it"
[ "$(sql "select count(*) from sessions where id in ('${leaving}', '${joined}') and updated_by is not null")" = 0 ] \
    || fail "expected moving the set not to count as changing either session"
for body in '{"session":1}' '{"session":null}' '{}' "{\"session\":\"${joined}\",\"position\":0}"; do
    json PUT "${SETS}/${leaving_sets[0]}/session" "$body"
    expect_status 400
done
for session in "$NOBODY" not-a-uuid; do
    json PUT "${SETS}/${leaving_sets[0]}/session" "{\"session\":\"${session}\"}"
    expect_status 400
    expect_body_contains '"error":"No such session"'
done
# The set is checked before the session.
for set in "$NOBODY" not-a-uuid; do
    json PUT "${SETS}/${set}/session" "{\"session\":\"${NOBODY}\"}"
    expect_status 404
    expect_body_contains '"error":"No such set"'
done

echo "  a set moved to a session while another transaction cancels it waits for it, and is refused, staying where it is"
hold_sessions_lock "update sessions set status = 'cancelled' where id = '${joined}'; update sets set status = 'cancelled' where session_id = '${joined}';"
send_in_background PUT "${SETS}/${leaving_sets[0]}/session" "{\"session\":\"${joined}\"}"
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_conflict 'This session is cancelled' "$joined"
[ "$(sets_in "$leaving")" = "${leaving_sets[0]} 0, ${leaving_sets[2]} 1" ] || fail "expected the set to stay where it was"
for session in "$leaving" "$joined"; do
    json DELETE "${SESSIONS}/${session}"
    expect_status 200
done

echo "  deleting a session and deleting an artist who played two of its sets wait for each other"
# Each one deletes the artist's rows in set_performers, in an order of its own, so they would deadlock if they didn't
# both take the sessions' lock first.
session_form POST "$SESSIONS" "$(session_json '"2027-03-01T16:00-05:00"' 120)"
doomed="$(first_id)"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Passager"}' "$ARTISTS"
passenger="$(first_id)"
for _ in 1 2; do
    json POST "${SESSIONS}/${doomed}/sets" "$(set_json "$(performers "$passenger")" 60)"
    expect_status 200
done
hold_sessions_lock ""
delete_in_background "${SESSIONS}/${doomed}" session
delete_in_background "${ARTISTS}/${passenger}" artist
wait_for_sessions_lock 2
release_sessions_lock
wait
[ "$(cat "${FILES}/session")" = 200 ] || fail "expected the session to be deleted, got $(cat "${FILES}/session")"
[ "$(cat "${FILES}/artist")" = 200 ] || fail "expected the artist to be deleted, got $(cat "${FILES}/artist")"

echo "  making a session a collective's takeover while the collective is deleted doesn't deadlock, and fails"
request --header "Cookie: ${cookie}" --form-string "collective={\"name\":\"Passage\",\"members\":[{\"id\":\"${ana}\"}],\"email\":\"passage@sessions.test\"}" "$COLLECTIVES"
expect_status 200
passage="$(first_id)"
# Another transaction holds the collective's row while the collective, which has no takeovers yet, is deleted, which
# takes the sessions' lock first, to check that it has none until it's deleted, like making the session its takeover,
# which then waits for it. Had deleting the collective not taken that lock, the session could become its takeover in the
# meantime, and the two could deadlock, or the delete fail on the session's foreign key.
hold_row collectives "$passage"
delete_in_background "${COLLECTIVES}/${passage}" delete
wait_for_sql "select exists (select from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'delete from \"collectives\"%')"
send_in_background PATCH "${SESSIONS}/${next}" "$(session_json '"2026-11-15T01:00-05:00"' 60 "\"type\":\"takeover\",\"takeover\":\"${passage}\"")"
wait_for_sessions_lock
release_row
wait_for_background
[ "$(cat "${FILES}/delete")" = 200 ] || fail "expected the collective to be deleted, got $(cat "${FILES}/delete")"
expect_status 400
expect_body_contains '"error":"No such collective"'
json GET "${SESSIONS}/${next}"
expect_body_contains '"type":"guest-mixes","takeover":null'

echo "  changing a set while one of its performers is deleted doesn't deadlock"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Éphémère"}' "$ARTISTS"
passing="$(first_id)"
json PATCH "${SETS}/${later}" "$(set_json "$(performers "$passing" "$brume")" 60)"
expect_status 200
# Another transaction holds the artist's row while the artist is deleted, then while the set is changed to keep them.
# Deleting the artist takes the sessions' lock, then waits for their row, so changing the set waits for that lock.
# Changing the set takes its rows in set_performers, then its performers' through the foreign key, the opposite order of
# deleting the artist, so it's only because both take the sessions' lock that they don't deadlock.
hold_row artists "$passing"
delete_in_background "${ARTISTS}/${passing}" delete
wait_for_sql "select exists (select from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'delete from \"artists\"%')"
send_in_background PATCH "${SETS}/${later}" "$(set_json "$(performers "$brume" "$passing")" 60)"
wait_for_sessions_lock
release_row
wait_for_background
[ "$(cat "${FILES}/delete")" = 200 ] || fail "expected the artist to be deleted, got $(cat "${FILES}/delete")"
expect_status 400
expect_body_contains '"error":"No such artist"'
json GET "${SESSIONS}/${next}"
expect_body_contains "{\"id\":\"${later}\",\"performers\":[{\"id\":\"${brume}\",\"name\":\"Brume\"}]"

echo "  a set can come from its performers' applications, one each, and a takeover from its collective's, which list them"
readonly APPLICATIONS="${BASE_URL}/api/admin/applications"
readonly SETS_APPLICATION="Each of a set's applications is one of its performers'"
readonly ONE_PER_PERFORMER='A set has at most one application per performer'
readonly SESSIONS_APPLICATION="A session's application is that of the collective whose takeover it is"
# application_for <"artistId" or "collectiveId"> <id> -- add an application for that artist or collective, and print its id.
application_for() {
    json POST "$APPLICATIONS" "{\"$1\":\"$2\",\"dates\":[\"2027-04-01\"],\"timeSlots\":[],\"performanceTypes\":[],\"otherPerformanceType\":\"\",\"details\":\"\"}"
    expect_status 200
    first_id
}
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Candidate"}' "$ARTISTS"
candidate="$(first_id)"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Rival"}' "$ARTISTS"
rival="$(first_id)"
request --header "Cookie: ${cookie}" --form-string "collective={\"name\":\"Candidats\",\"members\":[{\"id\":\"${candidate}\"}]}" "$COLLECTIVES"
candidates="$(first_id)"
artists_application="$(application_for artistId "$candidate")"
rivals_application="$(application_for artistId "$rival")"
collectives_application="$(application_for collectiveId "$candidates")"
session_form POST "$SESSIONS" "$(session_json '"2027-04-01T16:00-04:00"' 120 "\"type\":\"takeover\",\"takeover\":\"${candidates}\",\"application\":\"${collectives_application}\",\"name\":\"\"")"
expect_status 200
applied="$(first_id)"
expect_body_contains "\"application\":{\"id\":\"${collectives_application}\",\"receivedAt\":\""
json POST "${SESSIONS}/${applied}/sets" "$(set_json "$(performers "$brume" "$candidate")" 60 "\"applications\":[\"${artists_application}\"]")"
expect_status 200
expect_body_contains "\"applications\":[{\"id\":\"${artists_application}\",\"receivedAt\":\""
expect_body_contains "\"artistId\":\"${candidate}\"}],\"tracklist\":[],\"createdAt\""
applied_set="$(last_set)"
json POST "${SESSIONS}/${applied}/sets" "$(set_json "$(performers "$candidate")" 60 "\"applications\":[\"${artists_application}\"]")"
expect_status 200
rebooked="$(last_set)"
json GET "${APPLICATIONS}/${artists_application}"
expect_body_contains "\"sets\":[{\"id\":\"${applied_set}\",\"durationMinutes\":60,\"status\":\"planned\",\"session\":{\"id\":\"${applied}\",\"title\":\"CANDIDATS TAKEOVER\",\"start\":\"2027-04-01T16:00:00-04:00\"}},{\"id\":\"${rebooked}\""
expect_body_contains '"sessions":[]'
json GET "${APPLICATIONS}/${collectives_application}"
expect_body_contains "\"sets\":[],\"sessions\":[{\"id\":\"${applied}\",\"title\":\"CANDIDATS TAKEOVER\",\"start\":\"2027-04-01T16:00:00-04:00\",\"end\":\"2027-04-01T18:00:00-04:00\",\"durationMinutes\":120,\"status\":\"planned\"}]"

echo "  a change that would break those rules fails, and leaves the set or the session as it was"
# Taking a performer out keeps their application, which the request has to take out too.
for change in "{\"applications\":[\"${collectives_application}\"]}" "{\"applications\":[\"${rivals_application}\"]}" "{\"performers\":[{\"id\":\"${rival}\"}]}"; do
    json PATCH "${SETS}/${applied_set}" "$change"
    expect_status 400
    expect_body_contains "\"error\":\"${SETS_APPLICATION}\""
done
json PATCH "${SETS}/${applied_set}" "{\"applications\":[\"${artists_application}\",\"${NOBODY}\"]}"
expect_status 400
expect_body_contains '"error":"No such application"'
another_application="$(application_for artistId "$candidate")"
json PATCH "${SETS}/${applied_set}" "{\"applications\":[\"${artists_application}\",\"${another_application}\"]}"
expect_status 400
expect_body_contains "\"error\":\"${ONE_PER_PERFORMER}\""
json PATCH "${SESSIONS}/${applied}" "{\"application\":\"${artists_application}\"}"
expect_status 400
expect_body_contains "\"error\":\"${SESSIONS_APPLICATION}\""
json PATCH "${SESSIONS}/${applied}" "{\"takeover\":\"${ondes}\"}"
expect_status 400
expect_body_contains "\"error\":\"${SESSIONS_APPLICATION}\""
json PATCH "${SESSIONS}/${applied}" '{"type":"guest-mixes","takeover":null}'
expect_status 400
expect_body_contains '"error":"Only a takeover has an application"'
[ "$(sql "select count(*) from sets where session_id = '${applied}' and (updated_by is not null or array(select application_id from set_applications where set_id = sets.id) <> array['${artists_application}'::uuid])")" = 0 ] \
    || fail "expected the sets to be as they were"
[ "$(sql "select takeover_id = '${candidates}' and application_id = '${collectives_application}' and updated_by is null from sessions where id = '${applied}'")" = t ] \
    || fail "expected the session to be as it was"
# Unless the applications are changed in the same request.
json PATCH "${SETS}/${applied_set}" "{\"performers\":[{\"id\":\"${rival}\"}],\"applications\":[\"${rivals_application}\"]}"
expect_status 200

echo "  deleting an application takes it from its sets and sessions, which stay, unchanged otherwise"
json DELETE "${APPLICATIONS}/${collectives_application}"
expect_status 200
json GET "${SESSIONS}/${applied}"
expect_body_contains "\"takeover\":{\"id\":\"${candidates}\",\"name\":\"Candidats\"},\"application\":null"
[ "$(sql "select updated_by is null from sessions where id = '${applied}'")" = t ] || fail "expected the session not to count as changed"

echo "  giving a set an application while the application is deleted fails, rather than fail unexpectedly"
# Another transaction holds the application's row while it's deleted, which takes the sessions' lock first, like
# changing the set, which then waits for it, and finds no application.
hold_row applications "$artists_application"
delete_in_background "${APPLICATIONS}/${artists_application}" delete
wait_for_sql "select exists (select from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'delete from \"applications\"%')"
send_in_background PATCH "${SETS}/${applied_set}" "{\"performers\":[{\"id\":\"${candidate}\"}],\"applications\":[\"${artists_application}\"]}"
wait_for_sessions_lock
release_row
wait_for_background
[ "$(cat "${FILES}/delete")" = 200 ] || fail "expected the application to be deleted, got $(cat "${FILES}/delete")"
expect_status 400
expect_body_contains '"error":"No such application"'
json GET "${SESSIONS}/${applied}"
expect_body_contains "{\"id\":\"${rebooked}\",\"performers\":[{\"id\":\"${candidate}\",\"name\":\"Candidate\"}],"
[ "$(sql "select count(*) from set_applications join sets on sets.id = set_id where session_id = '${applied}'")" = 1 ] \
    || fail "expected only the set with the other application to keep it"

echo "  deleting an artist takes their applications from their sets"
json DELETE "${ARTISTS}/${rival}"
expect_status 200
[ "$(sql "select count(*) from set_applications join sets on sets.id = set_id where session_id = '${applied}'")" = 0 ] \
    || fail "expected the artist's application to be taken from their set"
json DELETE "${SESSIONS}/${applied}"
expect_status 200
json DELETE "${COLLECTIVES}/${candidates}"
expect_status 200
json DELETE "${ARTISTS}/${candidate}"
expect_status 200

echo "  a rejected application has no set or session that's planned or done, even while other requests change them"
readonly REJECTED="A rejected application has no set or session that's planned or done"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Refusée"}' "$ARTISTS"
refused="$(first_id)"
refused_application="$(application_for artistId "$refused")"
session_form POST "$SESSIONS" "$(session_json null 60)"
expect_status 200
undated="$(first_id)"
json POST "${SESSIONS}/${undated}/sets" "$(set_json "$(performers "$refused")" 60 "\"applications\":[\"${refused_application}\"]")"
expect_status 200
refused_set="$(last_set)"
json GET "${APPLICATIONS}/${refused_application}"
expect_body_contains '"status":"planned"'
json PUT "${APPLICATIONS}/${refused_application}/decision" '{"decision":"rejected"}'
expect_status 409
expect_body "^\\{\"ok\":false,\"error\":\"${REJECTED}\"}$"
# With its only set cancelled, which keeps it.
json PUT "${SETS}/${refused_set}/status" '{"status":"cancelled"}'
expect_status 200
json PUT "${APPLICATIONS}/${refused_application}/decision" '{"decision":"rejected"}'
expect_status 200
expect_body_contains "\"status\":\"rejected\",\"decision\":\"rejected\",\"decisionUpdatedBy\":\"${ADMIN_EMAIL}\""
expect_body_contains "\"sets\":[{\"id\":\"${refused_set}\",\"durationMinutes\":60,\"status\":\"cancelled\""
json PUT "${SETS}/${refused_set}/status" '{"status":"done"}'
expect_status 409
expect_body "^\\{\"ok\":false,\"error\":\"${REJECTED}\",\"session\":null,\"set\":null}$"
json POST "${SESSIONS}/${undated}/sets" "$(set_json "$(performers "$refused")" 60 "\"applications\":[\"${refused_application}\"]")"
expect_status 400
expect_body_contains "\"error\":\"${REJECTED}\""

echo "  un-cancelling a set waits for its application to be rejected, then fails"
json PUT "${APPLICATIONS}/${refused_application}/decision" '{"decision":"new"}'
expect_status 200
hold_sessions_lock "update applications set decision = 'rejected' where id = '${refused_application}';"
send_in_background PUT "${SETS}/${refused_set}/status" '{"status":"planned"}'
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_status 409
expect_body_contains "\"error\":\"${REJECTED}\""

echo "  rejecting an application waits for its set to be un-cancelled, then fails"
json PUT "${APPLICATIONS}/${refused_application}/decision" '{"decision":"accepted"}'
expect_status 200
hold_sessions_lock "update sets set status = 'planned' where id = '${refused_set}';"
send_in_background PUT "${APPLICATIONS}/${refused_application}/decision" '{"decision":"rejected"}'
wait_for_sessions_lock
release_sessions_lock
wait_for_background
expect_status 409
expect_body_contains "\"error\":\"${REJECTED}\""
[ "$(sql "select decision from applications where id = '${refused_application}'")" = accepted ] || fail "expected the application to stay accepted"
json DELETE "${SESSIONS}/${undated}"
expect_status 200
json DELETE "${ARTISTS}/${refused}"
expect_status 200

echo "  deleting an artist takes them out of their sets, which stay, even without performers"
json DELETE "${ARTISTS}/${brume}"
expect_status 200
json GET "${SESSIONS}/${next}"
expect_body_contains "{\"id\":\"${later}\",\"performers\":[]"
json GET "${SESSIONS}/${first}"
expect_body_contains "{\"id\":\"${second}\",\"performers\":[{\"id\":\"${ana}\",\"name\":\"Ana\"}]"

echo "  a collective can't be deleted while it has takeovers, which the 409 names, until they're of another type"
readonly HAS_TAKEOVERS='This collective has takeovers: give them another collective, or another type, first'
json DELETE "${COLLECTIVES}/${ondes}"
expect_conflict "$HAS_TAKEOVERS" "$canned"
# Changing its type alone, the takeover it would be without a collective's type is refused.
json PATCH "${SESSIONS}/${canned}" '{"type":"guest-mixes"}'
expect_status 400
expect_body_contains '"error":"Only a takeover has a collective"'
json PATCH "${SESSIONS}/${canned}" '{"type":"guest-mixes","takeover":null}'
expect_status 200
expect_body_contains '"type":"guest-mixes","takeover":null'
json DELETE "${COLLECTIVES}/${ondes}"
expect_conflict "$HAS_TAKEOVERS" "$first"
json GET "${COLLECTIVES}/${ondes}"
expect_status 200
json PATCH "${SESSIONS}/${first}" "$(session_json '"2026-11-14T21:00-05:00"' 240 '"type":"other"')"
expect_status 200
json DELETE "${COLLECTIVES}/${ondes}"
expect_status 200

echo "  a set without performers takes one again when its performers are changed, but its other fields and its status can still be changed"
json PATCH "${SETS}/${later}" "$(set_json '[]' 60)"
expect_status 400
expect_body_contains '"error":"A set has at least one performer"'
json PATCH "${SETS}/${later}" '{"durationMinutes":null,"genres":["ambient"]}'
expect_status 200
expect_body_contains "{\"id\":\"${later}\",\"performers\":[],\"durationMinutes\":null"
# Sets no longer have offsets.
json PATCH "${SETS}/${later}" '{"offsetMinutes":30}'
expect_status 400
expect_body_contains '"error":"Unknown field: `offsetMinutes`"'
json PUT "${SESSIONS}/${next}/status" '{"status":"planned"}'
expect_status 200
echo "  and a planned session becomes done once none of its sets is planned, and one is done"
json PUT "${SETS}/${later}/status" '{"status":"done"}'
expect_status 200
expect_body_contains "{\"id\":\"${later}\",\"performers\":[]"
[ "$(sql "select status || ' ' || status_updated_by from sessions where id = '${next}'")" = "done ${ADMIN_EMAIL}" ] \
    || fail "expected the session to be done, as the team member who marked its last set done"

echo "  a session or a set that doesn't exist can't be viewed, changed or deleted"
for id in "$NOBODY" not-a-uuid; do
    json GET "${SESSIONS}/${id}"
    expect_status 404
    json PATCH "${SESSIONS}/${id}" "$(session_json null 60)"
    expect_status 404
    json PUT "${SESSIONS}/${id}/status" '{"status":"done"}'
    expect_status 404
    json DELETE "${SESSIONS}/${id}"
    expect_status 404
    json PATCH "${SETS}/${id}" '{"genres":[]}'
    expect_status 404
    expect_body_contains '"error":"No such set"'
    json PUT "${SETS}/${id}/status" '{"status":"done"}'
    expect_status 404
    json DELETE "${SETS}/${id}"
    expect_status 404
done

echo "  deleting a set keeps its performers, and deleting a session deletes its sets, but not their performers"
json DELETE "${SETS}/${spare}"
expect_status 200
json GET "${SESSIONS}/${first}"
[ "$(set_ids)" = "${opening} ${second} ${unplaced} " ] || { _show_body; fail "expected the spare set to be gone"; }
json DELETE "${SESSIONS}/${first}"
expect_status 200
[ "$(sql "select count(*) from sets where session_id = '${first}'")" = 0 ] || fail "expected the session's sets to be deleted"
[ "$(sql "select count(*) from set_performers where set_id in ('${opening}', '${second}', '${unplaced}')")" = 0 ] \
    || fail "expected the rows of the session's sets in set_performers to be deleted"
json GET "${ARTISTS}/${ana}"
expect_status 200
for session in "$next" "$canned" "$other_canned" "$replacement"; do
    json DELETE "${SESSIONS}/${session}"
    expect_status 200
done
json GET "$SESSIONS"
expect_body_contains '"sessions":[]'
