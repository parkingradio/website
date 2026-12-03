#!/usr/bin/env bash
#
# The team endpoints of collectives work against a real database. The server's unit tests mock the database and the
# photos, so this is what covers the collectives and collective_members tables: contact emails being unique among
# collectives whatever their case, but any number of collectives without one, collectives listed by name, members kept
# in order, members created by name, the check on members that takes the database (artists who exist), artists returning
# their collectives, what deleting an artist or a collective does to the other, a collective's photo kept on disk,
# replaced on its own, then deleted, changing a collective while one of its members is deleted, and listing a
# collective's members as artists, in its order.

source "$(dirname "$0")/lib.sh"

readonly IP=198.51.100.19
readonly NOBODY=00000000-0000-4000-8000-000000000000

# Small images, and a JPEG cut short, which starts like one, but can't be read.
readonly FILES="$(mktemp -d)"
trap 'rm -rf "$FILES"' EXIT
make_image jpeg 64 48 > "${FILES}/photo.jpg"
make_image png 48 64 > "${FILES}/photo.png"
cut_short "${FILES}/photo.jpg" > "${FILES}/cut.jpg"

login "$IP" "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

# send <part> <method> <url> <JSON> [<photo file>] -- add an artist or a collective, as <part> says.
send() {
    local photo=()
    if [ -n "${5:-}" ]; then photo=(--form "photo=@$5"); fi
    request --header "Cookie: ${cookie}" --request "$2" --form-string "$1=$4" ${photo[@]+"${photo[@]}"} "$3"
}

# photo <url> <photo file> -- give a collective a photo, or replace its own.
photo() {
    request --header "Cookie: ${cookie}" --request PUT --form "photo=@$2" "$1"
}

# admin <method> <url> -- any other request, as the team member.
admin() {
    request --header "Cookie: ${cookie}" --request "$1" "$2"
}

# expect_no_artist <name> -- expect no artist to have this name, e.g. a member sent by name with a collective that was
# refused.
expect_no_artist() {
    admin GET "$ARTISTS"
    expect_status 200
    if printf '%s' "$BODY" | grep -Fq "\"name\":\"$1\""; then fail "expected no artist named $1"; fi
}

# artist_ids -- the ids of the artists in the body of the last request, in order, on one line, without those of the
# collectives they're in.
artist_ids() {
    printf '%s' "$BODY" | grep -o '"id":"[^"]*","createdAt"' | cut -d'"' -f4 | tr '\n' ' '
}

# profile_with <email> <member>... -- a collective's profile, as JSON, with this email and these members: each one the id
# of an artist, or name=<name> for a new artist.
#
# Writing the members out where the profile is sent wouldn't do anyway: macOS's bash expands the braces of
# "[{...},{...}]" in a command substitution within double quotes.
profile_with() {
    local email="$1" member members=""
    shift
    for member in "$@"; do
        if [[ "$member" == name=* ]]; then member="{\"name\":\"${member#name=}\"}"; else member="{\"id\":\"${member}\"}"; fi
        members="${members:+${members},}${member}"
    done
    printf '{"name":"Les Ondes","members":[%s],"country":"CA","city":"Québec","description":"Une description.",
"links":{"soundcloud":"https://soundcloud.com/lesondes"},"email":"%s","phone":"418 555-0123"}' "$members" "$email"
}

# profile <member>... -- the same, with the email of the collective that's changed throughout.
profile() {
    profile_with contact@collectives.test "$@"
}

readonly COLLECTIVES="${BASE_URL}/api/admin/collectives"
readonly ARTISTS="${BASE_URL}/api/admin/artists"

echo "  collectives can't be listed without a session"
request "$COLLECTIVES"
expect_status 401

echo "  there are no collectives yet"
admin GET "$COLLECTIVES"
expect_status 200
expect_body_contains '"collectives":[]'

send artist POST "$ARTISTS" '{"name":"Ana","email":"ana@collectives.test"}'
expect_status 200
ana="$(first_id)"
send artist POST "$ARTISTS" '{"name":"Brume"}'
expect_status 200
brume="$(first_id)"

echo "  an invalid profile is explained, in French"
send collective POST "$COLLECTIVES" "$(profile)" "${FILES}/photo.jpg"
expect_status 400
expect_body_contains 'Indiquez au moins un artiste du collectif.'
[ "$(photos_on_disk collectives)" = 0 ] || fail "expected no photo to be stored"

echo "  a photo that can't be read is refused, in French, and nothing is stored"
send collective POST "$COLLECTIVES" "$(profile "$brume" "$ana")" "${FILES}/cut.jpg"
expect_status 400
expect_body_contains 'La photo ne peut pas être lue : elle est endommagée, ou dépasse 100 millions de pixels.'
[ "$(photos_on_disk collectives)" = 0 ] && [ "$(sizes_on_disk collectives)" = 0 ] || fail "expected nothing to be stored"

echo "  a collective is added with its photo and members, in order, and read back as it was sent"
send collective POST "$COLLECTIVES" "$(profile "$brume" "$ana")" "${FILES}/photo.jpg"
expect_status 200
ondes="$(first_id)"
admin GET "${COLLECTIVES}/${ondes}"
expect_status 200
expect_body_contains "\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}]"
expect_body_contains '"links":{"soundcloud":"lesondes"}'
expect_body_contains "\"createdBy\":\"${ADMIN_EMAIL}\""
expect_body_contains '"hasPhoto":true'
admin GET "${COLLECTIVES}/${ondes}/photo"
expect_status 200
expect_header Content-Type 'image/jpeg'
[ "$(photos_on_disk collectives)" = 1 ] || fail "expected the collective's photo on disk, apart from artists' photos"
[ "$(sizes_on_disk collectives)" = 2 ] || fail "expected the sizes of the collective's photo on disk, made as it was sent"

echo "  another collective can't have the same contact email, whatever its case, and nothing sent with it is kept"
send collective POST "$COLLECTIVES" "$(profile_with CONTACT@collectives.test "$ana" name=Fantôme)" "${FILES}/photo.png"
expect_status 409
expect_body_contains 'Another collective has this email address'
[ "$(photos_on_disk collectives)" = 1 ] || fail "expected the refused photo to be deleted"
expect_no_artist Fantôme

echo "  but a collective can have an artist's email, and artists return the collectives they're in, by name"
send collective POST "$COLLECTIVES" "$(profile_with ana@collectives.test "$ana" | sed 's/Les Ondes/aube/')"
expect_status 200
aube="$(first_id)"
admin GET "${ARTISTS}/${ana}"
expect_body_contains "\"collectives\":[{\"id\":\"${aube}\",\"name\":\"aube\"},{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"}]"
admin GET "${ARTISTS}"
expect_body_contains "\"collectives\":[{\"id\":\"${aube}\",\"name\":\"aube\"},{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"}]"

echo "  collectives are listed by name, whatever its case, with their members"
admin GET "$COLLECTIVES"
expect_status 200
expect_body '"name":"aube".*"name":"Les Ondes"'
expect_body_contains "\"name\":\"aube\",\"members\":[{\"id\":\"${ana}\",\"name\":\"Ana\"}]"
expect_body_contains "\"name\":\"Les Ondes\",\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}]"

echo "  a member has to be an artist who exists, and nothing sent with them is kept"
for member in "$NOBODY" not-a-uuid; do
    json PATCH "${COLLECTIVES}/${ondes}" "$(profile name=Fantôme "$ana" "$member")"
    expect_status 400
    expect_body_contains '"error":"No such artist"'
done
expect_no_artist Fantôme
admin GET "${COLLECTIVES}/${ondes}"
expect_body_contains "\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"},{\"id\":\"${ana}\",\"name\":\"Ana\"}]"

echo "  a member is added by name, which creates them as an artist, and the members are reordered"
# The name that comes with Brume's id is ignored.
json PATCH "${COLLECTIVES}/${ondes}" "$(profile name=Cyan "$brume" | sed "s/\"id\":\"${brume}\"/&,\"name\":\"ignoré\"/")"
expect_status 200
expect_body_contains "\"updatedBy\":\"${ADMIN_EMAIL}\""
cyan="$(printf '%s' "$BODY" | grep -o '"id":"[^"]*","name":"Cyan"' | cut -d'"' -f4)"
expect_body_contains "\"members\":[{\"id\":\"${cyan}\",\"name\":\"Cyan\"},{\"id\":\"${brume}\",\"name\":\"Brume\"}]"
admin GET "${ARTISTS}/${cyan}"
expect_status 200
expect_body_contains '"name":"Cyan","country":"","city":"","genres":[],"bio":"","links":{},"email":null,"phone":""'
expect_body_contains "\"createdBy\":\"${ADMIN_EMAIL}\""
expect_body_contains "\"collectives\":[{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"}]"

echo "  a collective's members are listed as artists, in its order, and a collective that doesn't exist has none"
admin GET "${ARTISTS}?collective=${ondes}"
expect_status 200
[ "$(artist_ids)" = "${cyan} ${brume} " ] || { _show_body; fail "expected Cyan, then Brume"; }
expect_body_contains "\"collectives\":[{\"id\":\"${ondes}\",\"name\":\"Les Ondes\"}]"
# An artist's id isn't a collective's.
for id in "$NOBODY" not-a-uuid "$ana"; do
    admin GET "${ARTISTS}?collective=${id}"
    expect_status 200
    expect_body_contains '"artists":[]'
done
admin GET "${ARTISTS}?collective=${ondes}&collective=${aube}"
expect_status 400

echo "  the photo is replaced on its own, keeping the profile, then removed, and deleted each time"
json PATCH "${COLLECTIVES}/${ondes}" "$(profile "$brume")"
expect_status 200
photo "${COLLECTIVES}/${ondes}/photo" "${FILES}/photo.png"
expect_status 200
expect_body_contains "\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"}]"
admin GET "${COLLECTIVES}/${ondes}/photo"
expect_header Content-Type 'image/png'
[ "$(photos_on_disk collectives)" = 1 ] || fail "expected the replaced photo to be deleted"
photo "${COLLECTIVES}/${ondes}/photo" "${FILES}/cut.jpg"
expect_status 400
expect_body_contains 'La photo ne peut pas être lue'
[ "$(photos_on_disk collectives)" = 1 ] || fail "expected the photo that can't be read not to be stored"
admin DELETE "${COLLECTIVES}/${ondes}/photo"
expect_status 200
expect_body_contains '"hasPhoto":false'
[ "$(photos_on_disk collectives)" = 0 ] || fail "expected the removed photo to be deleted"
admin GET "${COLLECTIVES}/${ondes}/photo"
expect_status 404
expect_body_contains 'This collective has no photo'

echo "  deleting an artist takes them out of their collectives, which can be left without members"
admin DELETE "${ARTISTS}/${ana}"
expect_status 200
admin GET "${COLLECTIVES}/${aube}"
expect_status 200
expect_body_contains '"members":[]'
admin GET "${ARTISTS}?collective=${aube}"
expect_body_contains '"artists":[]'

echo "  some of a collective's fields are changed as JSON, keeping its members, even none, unless they're sent"
json PATCH "${COLLECTIVES}/${aube}" '{"description":"Sans membres."}'
expect_status 200
expect_body_contains '"description":"Sans membres."'
expect_body_contains '"members":[]'
json PATCH "${COLLECTIVES}/${aube}" '{"members":[]}'
expect_status 400
json PATCH "${COLLECTIVES}/${ondes}" '{"city":"Lévis"}'
expect_status 200
expect_body_contains "\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"}]"
expect_body_contains '"city":"Lévis","description":"Une description."'

echo "  changing a collective while one of its members is deleted doesn't deadlock"
send artist POST "$ARTISTS" '{"name":"Éphémère"}'
passing="$(first_id)"
json PATCH "${COLLECTIVES}/${ondes}" "$(profile "$passing" "$brume")"
expect_status 200
# Another transaction holds the artist's row while the artist is deleted, then while the collective is changed to keep
# them, so that both wait for it, the deletion first, which then takes the row first. Had changing the collective taken
# its memberships before its members' rows, the two would deadlock: Postgres would end one of them with an error, and
# its request would fail with 500. Each request is only sent once the one before it waits for the row, and the
# transaction holding it is cancelled once both do.
hold_row artists "$passing"
curl --silent --output /dev/null --write-out '%{http_code}' --header "Cookie: ${cookie}" --request DELETE \
    "${ARTISTS}/${passing}" > "${FILES}/delete" &
wait_for_sql "select exists (select from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'delete from \"artists\"%')"
curl --silent --output /dev/null --write-out '%{http_code}' --header "Cookie: ${cookie}" --request PATCH \
    --header 'Content-Type: application/json' --data "$(profile "$brume" "$passing")" "${COLLECTIVES}/${ondes}" > "${FILES}/patch" &
wait_for_sql "select exists (select from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'select %for share')"
release_row
wait
[ "$(cat "${FILES}/delete")" = 200 ] || fail "expected the artist to be deleted, got $(cat "${FILES}/delete")"
[ "$(cat "${FILES}/patch")" = 400 ] || fail "expected the collective's member not to exist anymore, got $(cat "${FILES}/patch")"
admin GET "${COLLECTIVES}/${ondes}"
expect_body_contains "\"members\":[{\"id\":\"${brume}\",\"name\":\"Brume\"}]"

echo "  deleting a collective keeps its members, and deletes its photo"
photo "${COLLECTIVES}/${ondes}/photo" "${FILES}/photo.jpg"
expect_status 200
admin DELETE "${COLLECTIVES}/${ondes}"
expect_status 200
admin GET "${COLLECTIVES}/${ondes}"
expect_status 404
[ "$(photos_on_disk collectives)" = 0 ] || fail "expected the deleted collective's photo to be deleted"
admin GET "${ARTISTS}/${brume}"
expect_status 200
expect_body_contains '"collectives":[]'

echo "  a collective is added without a country, city, description, links, email or phone, and read back that way"
send collective POST "$COLLECTIVES" '{"name":"Partiel","members":[{"id":"'"$brume"'"}],"country":"","city":"","description":"",
"links":{},"email":"","phone":""}'
expect_status 200
partial="$(first_id)"
admin GET "${COLLECTIVES}/${partial}"
expect_status 200
expect_body_contains '"country":"","city":"","description":"","links":{},"email":null,"phone":""'

echo "  another collective can be without an email too"
send collective POST "$COLLECTIVES" '{"name":"Anonyme","members":[{"id":"'"$brume"'"}]}'
expect_status 200
expect_body_contains '"email":null'
anonymous="$(first_id)"

echo "  a collective's email is taken out, which frees it for another collective"
send collective POST "$COLLECTIVES" "$(profile_with libre@collectives.test "$brume")"
expect_status 200
freed="$(first_id)"
json PATCH "${COLLECTIVES}/${freed}" '{"email":""}'
expect_status 200
expect_body_contains '"email":null'
send collective POST "$COLLECTIVES" "$(profile_with LIBRE@collectives.test "$brume")"
expect_status 200
expect_body_contains '"email":"LIBRE@collectives.test"'
taker="$(first_id)"
for removed in "$partial" "$anonymous" "$freed" "$taker"; do
    admin DELETE "${COLLECTIVES}/${removed}"
    expect_status 200
done

echo "  a collective that doesn't exist can't be viewed, changed or deleted"
for id in "$NOBODY" not-a-uuid; do
    admin GET "${COLLECTIVES}/${id}"
    expect_status 404
    admin GET "${COLLECTIVES}/${id}/photo"
    expect_status 404
    json PATCH "${COLLECTIVES}/${id}" "$(profile "$brume")"
    expect_status 404
    photo "${COLLECTIVES}/${id}/photo" "${FILES}/photo.png"
    expect_status 404
    admin DELETE "${COLLECTIVES}/${id}/photo"
    expect_status 404
    admin DELETE "${COLLECTIVES}/${id}"
    expect_status 404
done

admin DELETE "${COLLECTIVES}/${aube}"
expect_status 200
for removed in "$brume" "$cyan"; do
    admin DELETE "${ARTISTS}/${removed}"
    expect_status 200
done
