#!/usr/bin/env bash
#
# The public events, their sets, artists and collectives, in the server's Docker image: they're served without a
# session, once a session is announced, with its flyer, at one of its sizes, and the calendar feed has it. What's public
# is tested against a real database by the server's own tests (server/src/events/public.db.test.ts), the feed itself by
# server/src/events/calendar.test.ts, and the sizes of flyers by 028-photo-sizes.sh.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.33

readonly FILES="$(mktemp -d)"
trap 'rm -rf "$FILES"' EXIT
make_image jpeg 200 100 > "${FILES}/flyer.jpg"
flyer="$(flyer_path "${FILES}/flyer.jpg")"

login "$IP" "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Aube"}' "${BASE_URL}/api/admin/artists"
expect_status 200
aube="$(body_id)"
request --header "Cookie: ${cookie}" --form-string "collective={\"name\":\"Les Marées\",\"members\":[{\"id\":\"${aube}\"}],\"email\":\"marees@events.test\"}" \
    "${BASE_URL}/api/admin/collectives"
expect_status 200
marees="$(first_id)"
request --header "Cookie: ${cookie}" --form "flyer=@${FILES}/flyer.jpg" --form-string \
    "session={\"start\":\"2990-03-01T21:00-05:00\",\"durationMinutes\":120,\"type\":\"takeover\",\"takeover\":\"${marees}\",\"application\":null,\"name\":\"\",\"raEvent\":null,\"description\":\"\",\"assignees\":[],\"sets\":[{\"performers\":[{\"id\":\"${aube}\"}],\"durationMinutes\":60,\"performanceTypes\":[\"dj\"],\"otherPerformanceType\":\"\",\"genres\":[],\"soundcloudTrack\":null,\"youtubeVideo\":\"eVeNtSvId01\",\"applications\":[],\"tracklist\":[\"ID - ID\"]}]}" \
    "${BASE_URL}/api/admin/sessions"
expect_status 200
session="$(first_id)"
set_id="$(printf '%s' "$BODY" | grep -o '"sets":\[{"id":"[^"]*"' | cut -d'"' -f6)"
readonly RANGE='from=2990-03-01T00:00-05:00&to=2990-03-02T00:00-05:00'

echo "  a session that isn't announced, its artist and its collective aren't public"
for url in "/api/artists/${aube}" "/api/collectives/${marees}" "${flyer}/w320.v2.webp" "${flyer}/w1280.v2.webp"; do
    request "${BASE_URL}${url}"
    expect_status 404
done
request "${BASE_URL}/api/events?${RANGE}"
expect_status 200
expect_body '^\{"ok":true,"upcoming":\[\],"past":\[\]\}$'
request "${BASE_URL}/api/sets?${RANGE}"
expect_status 200
expect_body '^\{"ok":true,"sets":\[\]\}$'
request "${BASE_URL}/api/sets/${set_id}"
expect_status 404
request "${BASE_URL}/calendar.ics"
expect_status 200
expect_body_lacks "UID:${session}@parking.radio"

echo "  once it's announced, they're served to anyone, its flyer included"
json PUT "${BASE_URL}/api/admin/sessions/${session}/announced" '{"announced":true}'
expect_status 200
request "${BASE_URL}/api/events?${RANGE}"
expect_status 200
expect_body_contains "\"upcoming\":[{\"id\":\"${session}\",\"title\":\"LES MARÉES TAKEOVER\""
expect_body_contains "\"flyer\":{\"320\":\"${flyer}/w320.v2.webp\",\"1280\":\"${flyer}/w1280.v2.webp\"}"
expect_body_contains "\"lineup\":[{\"id\":\"${aube}\",\"name\":\"Aube\"}]"
# Without a cover, since the stand-in for YouTube doesn't have the thumbnail of a made-up video.
expect_body_contains '"youtubeVideo":{"id":"eVeNtSvId01","url":"https://www.youtube.com/watch?v=eVeNtSvId01"},"youtubeVideoOffsetMs":0,"cover":null'
# Which only the team sees.
expect_body_lacks 'tracklist'
echo "  and so are its sets, on their own"
request "${BASE_URL}/api/sets?${RANGE}&recorded=true"
expect_status 200
expect_body "^\\{\"ok\":true,\"sets\":\\[\\{\"id\":\"${set_id}\","
expect_body_contains "\"session\":{\"id\":\"${session}\",\"title\":\"LES MARÉES TAKEOVER\",\"start\":\"2990-03-01T21:00:00-05:00\",\"takeover\":{\"id\":\"${marees}\",\"name\":\"Les Marées\"}}"
request "${BASE_URL}/api/sets?${RANGE}&recorded=false"
expect_status 200
expect_body '^\{"ok":true,"sets":\[\]\}$'
request "${BASE_URL}/api/sets/${set_id}"
expect_status 200
expect_body "^\\{\"ok\":true,\"set\":\\{\"id\":\"${set_id}\","
echo "  a set without a track can't be made a staff pick"
json PUT "${BASE_URL}/api/admin/sets/${set_id}/staff-pick" '{"staffPick":true}'
expect_status 409
expect_body_contains '"error":"A set needs a SoundCloud track and a YouTube video to be made a staff pick","session":null,"set":null'
request "${BASE_URL}/api/weekly-staff-picks"
expect_status 200
expect_body '^\{"ok":true,"sets":\[\]\}$'
echo "  whether a set is a staff pick is public, but not who made it one"
sql "update sets set soundcloud_track_id = '27', soundcloud_track_url = 'https://soundcloud.com/parkingdotradio/events' where id = '${set_id}'" >/dev/null
json PUT "${BASE_URL}/api/admin/sets/${set_id}/staff-pick" '{"staffPick":true}'
expect_status 200
request "${BASE_URL}/api/sets?${RANGE}&staffPick=true"
expect_status 200
expect_body "^\\{\"ok\":true,\"sets\":\\[\\{\"id\":\"${set_id}\","
expect_body_contains '"staffPick":true'
expect_body_lacks 'staffPickUpdated'
request "${BASE_URL}/api/sets?${RANGE}&staffPick=false"
expect_status 200
expect_body '^\{"ok":true,"sets":\[\]\}$'
echo "  it's then among the week's, which are served to anyone, and stay the same when they're asked for again"
for _ in 1 2; do
    request "${BASE_URL}/api/weekly-staff-picks"
    expect_status 200
    expect_body "^\\{\"ok\":true,\"sets\":\\[\\{\"id\":\"${set_id}\","
    expect_body_contains '"soundcloudTrack":{"id":"27","url":"https://soundcloud.com/parkingdotradio/events"}'
    expect_body_lacks 'staffPickUpdated'
done
echo "  once it's unlisted, only its event has it, without its recording, until it's listed again"
json PUT "${BASE_URL}/api/admin/sets/${set_id}/unlisted" '{"unlisted":true}'
expect_status 200
for url in "/api/sets?${RANGE}" /api/weekly-staff-picks; do
    request "${BASE_URL}${url}"
    expect_status 200
    expect_body '^\{"ok":true,"sets":\[\]\}$'
done
for url in "/api/sets/${set_id}" "/api/sets/${set_id}/stream"; do
    request "${BASE_URL}${url}"
    expect_status 404
done
request "${BASE_URL}/api/events?${RANGE}"
expect_status 200
expect_body_contains "\"sets\":[{\"id\":\"${set_id}\","
expect_body_contains '"soundcloudTrack":null,"youtubeVideo":null,"youtubeVideoOffsetMs":0,"cover":null,"staffPick":false'
expect_body_contains "\"lineup\":[{\"id\":\"${aube}\",\"name\":\"Aube\"}]"
expect_body_lacks 'unlisted'
json PUT "${BASE_URL}/api/admin/sets/${set_id}/unlisted" '{"unlisted":false}'
expect_status 200
request "${BASE_URL}/api/sets/${set_id}"
expect_status 200
request "${BASE_URL}/api/artists/${aube}"
expect_status 200
expect_body "^\\{\"ok\":true,\"artist\":\\{\"id\":\"${aube}\",\"name\":\"Aube\","
request "${BASE_URL}/api/collectives/${marees}"
expect_status 200
expect_body_contains "\"members\":[{\"id\":\"${aube}\",\"name\":\"Aube\"}]"
expect_body_lacks 'marees@events.test'
curl --silent --output "${FILES}/served" "${BASE_URL}${flyer}/w1280.v2.webp"
[ "$(image_format "${FILES}/served")" = 'webp 100x200' ] || fail "expected the flyer's size, upright, as WebP"

echo "  the calendar feed has it, as iCalendar, which can be kept for 5 minutes"
request "${BASE_URL}/calendar.ics"
expect_status 200
expect_header 'Content-Type' 'text/calendar; charset=utf-8$'
expect_header 'Cache-Control' 'public, max-age=300$'
expect_body $'^BEGIN:VCALENDAR\r$'
expect_body_contains $'X-WR-CALNAME:Parking Radio\r'
expect_body_contains $'UID:'"${session}"$'@parking.radio\r'
expect_body $'^SUMMARY:LES MARÉES TAKEOVER\r$'
