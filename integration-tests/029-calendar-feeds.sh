#!/usr/bin/env bash
#
# Checks the calendar feeds against a real database. Adding one takes a link that gives a calendar over https, which
# these tests don't have, so this only checks what comes before reading it, and what fails to read:
# - the endpoints require a session
# - there are none until one is added
# - a link that isn't https or webcal, a missing or unknown kind, or fields the endpoint doesn't take, are refused
#   before the link is read
# - a link whose server can't be found fails with 503
# - a feed that's in the database is listed, and can be renamed without being read, but a new link whose server can't be
#   found fails with 503, without changing it; its kind changes without reading it; reading every feed again gives it,
#   with why its read failed; and it can be removed
# - the links are never given back, nor logged
# - the calendar gives the sessions of its days, those without a date, the feeds, and available time and sessions
#   outside protected time once there's a feed of holds, but never holds, nor conflicts, and refuses more than 400 days
# - with a feed of the stand-in for calendars that .env.example has the server use (CALENDAR_STAND_IN), which gives the
#   events its link says: its conflicts are listed, approved, with their reason, which reading the feeds again keeps,
#   and listed by whether they're approved; shortening the session keeps it; it no longer applies once the
#   unavailability changes, and is un-approved; moving the session away forgets it, and moving it back doesn't bring it
#   back; deleting the feed forgets its approvals; while there's a feed of holds, the session isn't outside protected
#   time while it's all during the stay, approved or not, but is once it goes past it
# - in the image, the server's module that goes through a feed's text (calendar/parse.js) starts its process, gets its
#   events back, and fails a feed that ical.js would go through without end, when its time is up, or it runs out of
#   memory. That's checked with the module, in a process of its own, rather than through the server, which can only read
#   a feed over https.

source "$(dirname "$0")/lib.sh"

readonly URL="${BASE_URL}/api/admin/calendar/feeds"
readonly SECRET='private-0b9c5e1f7a3d42'
since="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

echo "  the endpoints require a session"
request "$URL"
expect_status 401
request --request POST --header 'Content-Type: application/json' \
    --data "{\"name\":\"x\",\"kind\":\"holds\",\"link\":\"https://calendar.invalid/${SECRET}\"}" "$URL"
expect_status 401
request --request PATCH --header 'Content-Type: application/json' --data '{"name":"x"}' "${URL}/00000000-0000-4000-8000-000000000000"
expect_status 401
request --request DELETE "${URL}/00000000-0000-4000-8000-000000000000"
expect_status 401
request --request POST "${URL}/refresh"
expect_status 401

login 198.51.100.32 "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

# add <body> -- add a feed, as the team member.
add() {
    request --header "Cookie: ${cookie}" --request POST --header 'Content-Type: application/json' --data "$1" "$URL"
}

# change <id> <body> -- change a feed, as the team member.
change() {
    request --header "Cookie: ${cookie}" --request PATCH --header 'Content-Type: application/json' --data "$2" "${URL}/$1"
}

# expect_link <link> -- expect the feed FEED to have this link in the database, since no endpoint gives it back.
expect_link() {
    [ "$(sql "select link from calendar_feeds where id = '${FEED}'")" = "$1" ] || fail "expected the feed's link to be $1"
}

echo "  there are none until one is added"
request --header "Cookie: ${cookie}" "$URL"
expect_status 200
expect_body_contains '{"ok":true,"total":0,"feeds":[]}'
request --header "Cookie: ${cookie}" --request POST "${URL}/refresh"
expect_status 200
expect_body_contains '{"ok":true,"total":0,"feeds":[]}'

echo "  a link that isn't https or webcal, a missing or unknown kind, e.g. the former \"occupations\", or a field it doesn't take, is refused before it's read"
add "{\"name\":\"Team\",\"kind\":\"unavailabilities\",\"link\":\"http://example.com/${SECRET}.ics\"}"
expect_status 400
expect_body_contains 'The link must be an https or webcal link'
add "{\"name\":\"Team\",\"link\":\"webcal://calendar.invalid/${SECRET}.ics\"}"
expect_status 400
expect_body_contains '`kind`'
add "{\"name\":\"Team\",\"kind\":\"occupations\",\"link\":\"webcal://calendar.invalid/${SECRET}.ics\"}"
expect_status 400
expect_body_contains '`kind`: The kind must be one of unavailabilities, holds'
add "{\"name\":\"Team\",\"kind\":\"unavailabilities\",\"link\":\"https://example.com/${SECRET}.ics\",\"url\":\"x\"}"
expect_status 400
expect_body_contains 'Unknown field: `url`'

echo "  a link whose server can't be found fails with 503, and isn't added"
add "{\"name\":\"Team\",\"kind\":\"unavailabilities\",\"link\":\"webcal://calendar.invalid/${SECRET}.ics\"}"
expect_status 503
expect_body_contains "The link can't be read"
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains '"total":0'

echo "  a feed is listed, without its link, can be changed, keeping its link, and removed, once"
readonly FEED='6f1c3c8e-1b7a-4c1e-9d3f-2a1b0c9d8e7f'
sql "insert into calendar_feeds (id, name, kind, link, created_by)
     values ('${FEED}', 'Séjours', 'unavailabilities', 'https://calendar.invalid/${SECRET}-stays.ics', '${ADMIN_EMAIL}')"
request --header "Cookie: ${cookie}" "$URL"
expect_status 200
expect_body_contains '"total":1'
expect_body_contains "\"name\":\"Séjours\",\"kind\":\"unavailabilities\",\"createdBy\""
expect_body_lacks "$SECRET"
change "$FEED" '{}'
expect_status 400
expect_body_contains 'There must be at least one field to change'
change "$FEED" '{"privateTitles":true}'
expect_status 400
expect_body_contains 'Unknown field: `privateTitles`'
change 00000000-0000-4000-8000-000000000000 '{"name":"x"}'
expect_status 404
# Its own link, as a webcal link, isn't read.
change "$FEED" "{\"name\":\"Invités\",\"link\":\"webcal://calendar.invalid/${SECRET}-stays.ics\"}"
expect_status 200
expect_body_contains "\"name\":\"Invités\",\"kind\":\"unavailabilities\",\"createdBy\""
expect_body_contains "\"updatedBy\":\"${ADMIN_EMAIL}\""
expect_body_lacks "$SECRET"
expect_link "https://calendar.invalid/${SECRET}-stays.ics"
change "$FEED" "{\"name\":\"Other\",\"link\":\"https://calendar.invalid/${SECRET}-other.ics\"}"
expect_status 503
expect_body_contains "The link can't be read"
expect_body_lacks "$SECRET"
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains "\"name\":\"Invités\",\"kind\":\"unavailabilities\",\"createdBy\""
expect_link "https://calendar.invalid/${SECRET}-stays.ics"
echo "  its kind changes without reading it"
change "$FEED" '{"kind":"holds"}'
expect_status 200
expect_body_contains "\"name\":\"Invités\",\"kind\":\"holds\",\"createdBy\""
expect_body_contains '"readAt":null,"error":null'
expect_link "https://calendar.invalid/${SECRET}-stays.ics"
change "$FEED" '{"kind":"occupations"}'
expect_status 400
expect_body_contains '`kind`: The kind must be one of unavailabilities, holds'
echo "  reading every feed again reads it, and gives it once that has failed"
request --header "Cookie: ${cookie}" --request POST "${URL}/refresh"
expect_status 200
expect_body_contains "\"total\":1,\"feeds\":[{\"id\":\"${FEED}\",\"name\":\"Invités\",\"kind\":\"holds\",\"createdBy\""
expect_body_lacks "$SECRET"
expect_body_contains "\"readAt\":null,\"error\":\"The link can't be read: its server can't be found\"}]}"
request --header "Cookie: ${cookie}" --request DELETE "${URL}/${FEED}"
expect_status 200
request --header "Cookie: ${cookie}" --request DELETE "${URL}/${FEED}"
expect_status 404
request --header "Cookie: ${cookie}" "$URL"
expect_body_contains '"total":0'

echo "  the calendar gives the sessions of its days, those without a date, the feeds, availability but never holds, and refuses more than 400 days"
readonly CALENDAR="${BASE_URL}/api/admin/calendar"
request "${CALENDAR}?from=2031-03-10&to=2031-03-10"
expect_status 401
# Years from now, and without a start, so that the sessions of other tests are in neither.
sql "insert into sessions (id, created_by, start_at, duration_minutes, type, name, status)
     values ('8a6d1f0e-2b3c-4d5e-8f70-112233445566', '${ADMIN_EMAIL}', '2031-03-10 23:00-04', 60, 'other', 'Atelier', 'cancelled'),
            ('8a6d1f0e-2b3c-4d5e-8f70-112233445567', '${ADMIN_EMAIL}', null, 60, 'other', 'Sans date', 'planned')"
request --header "Cookie: ${cookie}" "${CALENDAR}?from=2031-03-10&to=2031-03-10"
expect_status 200
expect_body_contains '"feeds":[],"sessions":[{"id":"8a6d1f0e-2b3c-4d5e-8f70-112233445566"'
expect_body_contains '"start":"2031-03-10T23:00:00-04:00","end":"2031-03-11T00:00:00-04:00"'
expect_body_contains '"unavailabilities":[],"availability":[],"unprotectedSessions":'
expect_body_lacks '"conflicts"'
expect_body_contains '"unprotectedSessions":[],"unassignedSessions":'
expect_body_contains '"undatedSessions":[{"id":"8a6d1f0e-2b3c-4d5e-8f70-112233445567"'
request --header "Cookie: ${cookie}" "${CALENDAR}?from=2031-03-10&to=2032-04-13"
expect_status 400
expect_body_contains '{"ok":false,"error":"The calendar has at most 400 days, `from` and `to` included"}'
sql "delete from sessions where id in ('8a6d1f0e-2b3c-4d5e-8f70-112233445566', '8a6d1f0e-2b3c-4d5e-8f70-112233445567')"
# With a feed of holds that can't be read, nothing is protected: there's no available time, and a planned session in the
# next days is outside protected time, whatever the days asked for.
readonly HOLDS='9b8c7d6e-5f4a-4b3c-8d2e-1f0a9b8c7d6e'
readonly UPCOMING='8a6d1f0e-2b3c-4d5e-8f70-112233445568'
sql "insert into calendar_feeds (id, name, kind, link, created_by)
     values ('${HOLDS}', 'Loft', 'holds', 'https://calendar.invalid/${SECRET}-loft.ics', '${ADMIN_EMAIL}')"
sql "insert into sessions (id, created_by, start_at, duration_minutes, type, name, status)
     values ('${UPCOMING}', '${ADMIN_EMAIL}', now() + interval '10 days', 60, 'other', 'Bientôt', 'planned')"
request --header "Cookie: ${cookie}" "${CALENDAR}?from=2031-03-10&to=2031-03-10"
expect_status 200
expect_body_contains "\"kind\":\"holds\""
expect_body_lacks "$SECRET"
expect_body_contains "\"unprotectedSessions\":[{\"id\":\"${UPCOMING}\",\"title\":\"Bientôt\",\"start\":"
# Without an assignee, it needs one too, whatever the feeds.
[ "$(printf '%s' "$BODY" | grep -o "{\"id\":\"${UPCOMING}\",\"title\":\"Bientôt\"" | wc -l | tr -d ' ')" = 2 ] \
    || fail "expected the session to be outside protected time and without an assignee"
# On the session's day, in Québec.
day="$(sql "select to_char(start_at at time zone 'America/Toronto', 'YYYY-MM-DD') from sessions where id = '${UPCOMING}'")"
request --header "Cookie: ${cookie}" "${CALENDAR}?from=${day}&to=${day}"
expect_status 200
expect_body_contains '"unavailabilities":[],"availability":[]'
expect_body_lacks '"holds":'
sql "delete from sessions where id = '${UPCOMING}'"
sql "delete from calendar_feeds where id = '${HOLDS}'"

echo "  conflicts require a session, and approving one needs it to be there"
readonly CONFLICTS="${BASE_URL}/api/admin/calendar/conflicts"
readonly NO_CONFLICT='00000000000000000000000000000000'
request "$CONFLICTS"
expect_status 401
# Today, and 20 days from now, in Québec.
today="$(sql "select to_char((now() at time zone 'America/Toronto')::date, 'YYYY-MM-DD')")"
day="$(sql "select to_char((now() at time zone 'America/Toronto')::date + 20, 'YYYY-MM-DD')")"
json GET "$CONFLICTS"
expect_status 200
expect_body_contains "{\"ok\":true,\"from\":\"${today}\",\"to\":\""
expect_body_contains '"feeds":[],"total":0,"conflicts":[]}'
json PUT "${CONFLICTS}/${NO_CONFLICT}/approval" '{"reason":"Prévu"}'
expect_status 404
expect_body_contains '{"ok":false,"error":"No such conflict"}'

echo "  a feed of the stand-in for calendars gives its conflicts, which are approved, and un-approved"
readonly GUESTS='8a6d1f0e-2b3c-4d5e-8f70-112233445569'
sql "insert into sessions (id, created_by, start_at, duration_minutes, type, name, status)
     values ('${GUESTS}', '${ADMIN_EMAIL}', ('${day} 20:00'::timestamp at time zone 'America/Toronto'), 120, 'other', 'Invités', 'planned')"
# stay <end> -- the link of a stand-in feed with a stay on the session's day, from 19:00 to <end>.
stay() {
    printf 'https://calendar.stand-in.invalid/%s-stays.ics?event=%sT19:00/%sT%s/Séjour' "$SECRET" "$day" "$day" "$1"
}
json POST "$URL" "{\"name\":\"Séjours\",\"kind\":\"unavailabilities\",\"link\":\"$(stay 23:00)\"}"
expect_status 200
feed="$(body_id)"
expect_body_contains '"error":null'
expect_body_lacks "$SECRET"
# conflict_id -- the id of the first conflict in the body of the last request.
conflict_id() {
    printf '%s' "$BODY" | grep -o '"conflicts":\[{"id":"[0-9a-f]*"' | cut -d'"' -f6
}
json GET "${CONFLICTS}?approved=false"
expect_status 200
expect_body_contains '"total":1,"conflicts":[{"id":"'
expect_body_contains "\"session\":{\"id\":\"${GUESTS}\",\"title\":\"Invités\""
expect_body_contains "\"unavailability\":{\"feedId\":\"${feed}\""
expect_body_contains '"approval":null}]}'
expect_body_lacks "$SECRET"
conflict="$(conflict_id)"
echo "  the time the session overlaps the stay doesn't count against protected time"
# A feed of holds without any, so that nothing protects the session.
json POST "$URL" "{\"name\":\"Loft\",\"kind\":\"holds\",\"link\":\"https://calendar.stand-in.invalid/${SECRET}-loft.ics\"}"
expect_status 200
holds="$(body_id)"
# unprotected -- whether the session is outside protected time, as the calendar of its day gives it.
unprotected() {
    json GET "${CALENDAR}?from=${day}&to=${day}"
    expect_status 200
    printf '%s' "$BODY" | sed -n 's/.*"unprotectedSessions":\(\[[^]]*\]\).*/\1/p' | grep -qF "\"id\":\"${GUESTS}\""
}
readonly SESSIONS="${BASE_URL}/api/admin/sessions"
if unprotected; then fail "expected the session, all during the stay, not to be outside protected time"; fi
# Until midnight, past the stay's end, at 23:00.
json PATCH "${SESSIONS}/${GUESTS}" '{"durationMinutes":240}'
expect_status 200
unprotected || fail "expected the session to be outside protected time once it goes past the stay"
json PATCH "${SESSIONS}/${GUESTS}" '{"durationMinutes":120}'
expect_status 200
json PUT "${CONFLICTS}/${conflict}/approval" '{"reason":"  Artiste invité au studio "}'
expect_status 200
expect_body_contains "\"approval\":{\"reason\":\"Artiste invité au studio\",\"approvedBy\":\"${ADMIN_EMAIL}\",\"approvedAt\":\""
if unprotected; then fail "expected the session, all during the stay, not to be outside protected time once approved"; fi
json DELETE "${URL}/${holds}"
expect_status 200
json GET "${CONFLICTS}?approved=true"
expect_body_contains "\"total\":1,\"conflicts\":[{\"id\":\"${conflict}\""
json GET "${CONFLICTS}?approved=false"
expect_body_contains '"total":0,"conflicts":[]'
echo "  shortening the session keeps its approval, while it still overlaps the stay"
json PATCH "${SESSIONS}/${GUESTS}" '{"durationMinutes":60}'
expect_status 200
json GET "${CONFLICTS}?approved=true"
expect_body_contains "\"total\":1,\"conflicts\":[{\"id\":\"${conflict}\""
echo "  reading the feeds again keeps the approval, which the calendar doesn't give"
json POST "${URL}/refresh"
expect_status 200
json GET "${CONFLICTS}?approved=true"
expect_body_contains "\"total\":1,\"conflicts\":[{\"id\":\"${conflict}\""
json GET "${CALENDAR}?from=${day}&to=${day}"
expect_status 200
expect_body_contains '"title":"Séjour"'
expect_body_lacks "$SECRET"
expect_body_lacks 'approval'
echo "  once the stay changes, its conflict is another one, which needs settling, and is un-approved"
json PATCH "${URL}/${feed}" "{\"link\":\"$(stay 23:30)\"}"
expect_status 200
json GET "${CONFLICTS}?approved=true"
expect_body_contains '"total":0'
json GET "${CONFLICTS}?approved=false"
expect_body_contains '"total":1'
changed="$(conflict_id)"
[ "$changed" != "$conflict" ] || fail "the conflict kept its id once the stay changed"
json PUT "${CONFLICTS}/${conflict}/approval" '{"reason":"Prévu"}'
expect_status 404
json PUT "${CONFLICTS}/${changed}/approval" '{"reason":"Prévu"}'
expect_status 200
json DELETE "${CONFLICTS}/${changed}/approval"
expect_status 200
expect_body_contains '"approval":null}}'
json GET "${CONFLICTS}?approved=true"
expect_body_contains '"total":0'
echo "  moving the session away forgets its approvals, which moving it back doesn't bring back"
json PUT "${CONFLICTS}/${changed}/approval" '{"reason":"Prévu"}'
expect_status 200
# start_in <interval> -- the session's start, that much later, as requests send it.
start_in() {
    sql "set timezone to 'America/Toronto'; select to_char(start_at + interval '$1', 'YYYY-MM-DD\"T\"HH24:MITZH:TZM') from sessions where id = '${GUESTS}'"
}
json PATCH "${SESSIONS}/${GUESTS}" "{\"start\":\"$(start_in '2 days')\"}"
expect_status 200
[ "$(sql "select count(*) from calendar_conflict_approvals where session_id = '${GUESTS}'")" = 0 ] || fail "moving the session away kept its approvals"
json PATCH "${SESSIONS}/${GUESTS}" "{\"start\":\"$(start_in '-2 days')\"}"
expect_status 200
json GET "${CONFLICTS}?approved=false"
expect_body_contains "\"total\":1,\"conflicts\":[{\"id\":\"${changed}\""
echo "  removing the feed forgets its approvals"
json PUT "${CONFLICTS}/${changed}/approval" '{"reason":"Prévu"}'
expect_status 200
[ "$(sql "select count(*) from calendar_conflict_approvals where feed_id = '${feed}'")" = 1 ] || fail "expected the feed's approval"
json DELETE "${URL}/${feed}"
expect_status 200
[ "$(sql "select count(*) from calendar_conflict_approvals")" = 0 ] || fail "removing the feed kept its approvals"
json GET "${CONFLICTS}"
expect_body_contains '"total":0'
sql "delete from sessions where id = '${GUESTS}'"

echo "  the links are never logged"
if docker logs --since "$since" "$CONTAINER" 2>&1 | grep -qF "$SECRET"; then fail "the server logged a feed's link"; fi

echo "  in the image, a feed's text is gone through in a process of its own, which stops"
# parse <rule> <options> -- go through a feed with one event that recurs by the rule, with the server's own module, in
# its image, and with parseFeed's options, a JavaScript object, printing how many events it has, or why it failed.
parse() {
    docker exec "$CONTAINER" node --input-type=module --eval "
        import { parseFeed } from '/app/server/dist/calendar/parse.js'
        const text = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a', 'DTSTART:20200101T100000Z',
          'DTEND:20200101T110000Z', 'RRULE:$1', 'END:VEVENT', 'END:VCALENDAR', ''].join('\\r\\n')
        parseFeed({ text, from: new Date('2019-01-01'), to: new Date('2021-01-01') }, $2)
          .then(({ events }) => console.log('events:', events.length), (error) => console.log(error.message))"
}
# expect_parse <rule> <pattern> [<options>] -- expect going through the rule's feed to print something that matches.
expect_parse() {
    local output
    output="$(parse "$1" "${3:-"{}"}")"
    printf '%s' "$output" | grep -qE -- "$2" || fail "expected $1 to give \"$2\", got: ${output}"
}
expect_parse 'FREQ=DAILY;COUNT=3' '^events: 3$'
# Every day of February 30, which ical.js goes on looking for, filling its caches, until the process is killed, or runs
# out of memory.
expect_parse 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30' "^The link can't be read: it takes (more than [0-9]+ seconds|too much memory) to go through$"
expect_parse 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30' "^The link can't be read: it takes too much memory to go through$" '{ maxMemoryMb: 32 }'
