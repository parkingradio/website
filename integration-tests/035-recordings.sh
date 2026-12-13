#!/usr/bin/env bash
#
# Parking Radio's tracks on SoundCloud and the YouTube channel's videos, against a real database, with the stand-ins for
# SoundCloud and YouTube that .env.example has the server use (SOUNDCLOUD_STAND_IN and YOUTUBE_STAND_IN), which list the
# tracks of server/src/radio/stand-in-tracks.ts and the videos of server/src/video/stand-in-videos.ts:
# - once the credentials, and Parking Radio's account, are entered, they're listed, the most recent first
# - each one has the set it's linked to, if any, but a set's private or made-up track, or its made-up video, isn't listed
# - they're narrowed down to those linked to a set, or those dated in a time range, which has to be one
# What's refused before the credentials are entered is checked by 015-soundcloud-credentials.sh and 025-video.sh.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.39
readonly TRACKS="${BASE_URL}/api/admin/radio/soundcloud-tracks"
readonly VIDEOS="${BASE_URL}/api/admin/video/youtube-videos"
# MAYB's track and video, which the stand-ins list.
readonly TRACK='https://soundcloud.com/parkingdotradio/mayb'
readonly TRACK_ID='2451855138'
readonly VIDEO='V6ydTaH4Uls'
readonly MADE_UP_TRACK='https://soundcloud.com/parkingdotradio/integration-recordings/s-SeCrEt35'

cookie="$(session_of "$ADMIN_EMAIL" "$ADMIN_PASSWORD")"

echo "  once the credentials, and Parking Radio's account, are entered, they're listed, the most recent first"
json PUT "${BASE_URL}/api/admin/radio/credentials" '{"clientId":"stand-in","clientSecret":"stand-in"}'
expect_status 200
json PUT "${BASE_URL}/api/admin/radio/soundcloud-account" '{"account":"parkingdotradio"}'
expect_status 200
json PUT "${BASE_URL}/api/admin/video/credentials" '{"channelId":"UCvMw4qUIPPwkcZmBRRS0vNA","apiKey":"AIza-integration-recordings"}'
expect_status 200
json GET "$TRACKS"
expect_status 200
expect_body '^\{"ok":true,"total":19,"tracks":\[\{"id":"2454521721","url":"https://soundcloud.com/parkingdotradio/cech","title":"CECH \| parking.radio \| 2026.12.10","createdAt":"2026-12-10T14:51:18-05:00","durationMs":4659630,"set":'
json GET "$VIDEOS"
expect_status 200
expect_body '^\{"ok":true,"total":[0-9]+,"videos":\[\{"id":"'
expect_body_contains '{"id":"ssDxPTmNWIw","url":"https://www.youtube.com/watch?v=ssDxPTmNWIw","title":"CECH | parking.radio | 2026.12.10","publishedAt":"2026-12-11T03:03:34-05:00","liveStartedAt":"2026-12-10T13:32:22-05:00","set":'

echo "  each one has the set it's linked to, if any, but a set's private or made-up track, or its made-up video, isn't listed"
request --header "Cookie: ${cookie}" --form-string 'artist={"name":"Enregistreuse"}' "${BASE_URL}/api/admin/artists"
expect_status 200
artist="$(body_id)"
set_json() {
    printf '{"performers":[{"id":"%s"}],"durationMinutes":60,"performanceTypes":["dj"],"otherPerformanceType":"","genres":[],"soundcloudTrack":"%s","youtubeVideo":"%s","applications":[]}' \
        "$artist" "$1" "$2"
}
request --header "Cookie: ${cookie}" --form-string \
    "session={\"start\":\"2989-03-01T21:00-05:00\",\"durationMinutes\":120,\"type\":\"other\",\"takeover\":null,\"application\":null,\"name\":\"NUIT ENREGISTRÉE\",\"raEvent\":null,\"description\":\"\",\"assignees\":[],\"sets\":[$(set_json "$TRACK" "$VIDEO"),$(set_json "$MADE_UP_TRACK" rEcOrDiNgS1)]}" \
    "${BASE_URL}/api/admin/sessions"
expect_status 200
session="$(first_id)"
linked="$(sql "select id from sets where youtube_video_id = '${VIDEO}'")"
readonly LINKED_SET="\"set\":{\"id\":\"${linked}\",\"status\":\"planned\",\"performers\":[{\"id\":\"${artist}\",\"name\":\"Enregistreuse\"}],\"session\":{\"id\":\"${session}\",\"title\":\"NUIT ENREGISTRÉE\",\"start\":\"2989-03-01T21:00:00-05:00\"}}"
json GET "$TRACKS"
expect_status 200
expect_body_contains "{\"id\":\"${TRACK_ID}\",\"url\":\"${TRACK}\","
expect_body_contains "$LINKED_SET"
expect_body_lacks 'integration-recordings'
expect_body_lacks 'SeCrEt35'
json GET "$VIDEOS"
expect_status 200
expect_body_contains "{\"id\":\"${VIDEO}\","
expect_body_contains "$LINKED_SET"
expect_body_lacks 'rEcOrDiNgS1'

echo "  they're narrowed down to those linked to a set, or those dated in a time range, which has to be one"
json GET "${TRACKS}?linked=true&from=2026-12-07T00:00-05:00&to=2026-12-08T00:00-05:00"
expect_status 200
expect_body "^\\{\"ok\":true,\"total\":1,\"tracks\":\\[\\{\"id\":\"${TRACK_ID}\",.*\\}\\]\\}$"
json GET "${VIDEOS}?linked=false&from=2026-12-07T00:00-05:00&to=2026-12-08T00:00-05:00"
expect_status 200
expect_body_contains '"total":2,'
expect_body_lacks "$VIDEO"
json GET "${TRACKS}?linked=maybe"
expect_status 400
expect_body '^\{"ok":false,"error":"`linked` must be true or false"\}$'
json GET "${VIDEOS}?from=2026-12-08T00:00-05:00&to=2026-12-07T00:00-05:00"
expect_status 400
expect_body '^\{"ok":false,"error":"`from` must be before `to`"\}$'
