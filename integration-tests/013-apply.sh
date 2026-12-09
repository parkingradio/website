#!/usr/bin/env bash
#
# Checks applying (`POST /api/applications`) against a real database and Cloudflare's real Turnstile endpoint. It uses
# Cloudflare's test keys from .env.example, whose secret key accepts every token. The unit tests fake both the database
# and Turnstile, so this is where we check that:
# - a new artist who applies is created along with their application, both with a null createdBy, with or without a
#   photo, and the application is received when it's created
# - an artist who already exists (same email, ignoring case) can't apply again, and the photo they sent is deleted
# - a new collective that applies is created along with its artists, in order, with their profiles and the photos sent
#   for them, and its application, all with a null createdBy, and its photo
# - an error about one of a collective's artists says which one
# - a collective that already exists (same email, ignoring case) can't apply again, and nothing it sent is kept, neither
#   its artists nor any photo, but a collective can have an artist's email
# - if two people apply with the same new email at the same time, only one artist is created
# - an application without a token is refused
# - an artist can't leave out their city, which only the team can, like their country, genres, links or phone
# - applications are rate limited per CF-Connecting-IP

source "$(dirname "$0")/lib.sh"

readonly PHOTO="$(mktemp)"
readonly EMPTY="$(mktemp)"
readonly CUT="$(mktemp)"
# Other photos, unlike any that another check keeps, since one that's the same as a photo that's kept is kept once (see
# "Photos" in docs/design/server/artists.md).
readonly OTHER="$(mktemp)"
readonly THIRD="$(mktemp)"
trap 'rm -f "$PHOTO" "$EMPTY" "$CUT" "$OTHER" "$THIRD"' EXIT
make_image jpeg 64 48 > "$PHOTO"
make_image jpeg 45 60 > "$OTHER"
make_image png 52 39 > "$THIRD"
# A JPEG cut short, which starts like one, but can't be read.
cut_short "$PHOTO" > "$CUT"

# profile <name> <email> -- an artist's profile, as JSON, as the form sends it.
profile() {
    printf '{"kind":"artist","name":"%s","country":"CA","city":"Montréal","genres":["house"],"bio":"Une bio.","links":{"instagram":"@applicant"},"email":"%s","phone":"514 555-0123"}' \
        "$1" "$2"
}

# member <name> -- one of a collective's artists, as JSON, as the form sends them.
member() {
    printf '{"name":"%s","country":"FR","city":"Lyon","genres":["techno","acid"],"bio":"La bio de %s.","links":{"soundcloud":"https://soundcloud.com/%s"}}' \
        "$1" "$1" "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
}

# collective <name> <email> <members> -- a collective's profile, with its artists, as JSON, as the form sends it.
collective() {
    printf '{"kind":"collective","name":"%s","country":"CA","city":"Montréal","description":"Une description.","links":{"instagram":"@collectif"},"email":"%s","phone":"514 555-0123","members":[%s]}' \
        "$1" "$2" "$3"
}

readonly APPLICATION='{"dates":["2027-03-12"],"timeSlots":[{"start":"18:00","end":"22:00"}],"performanceTypes":["dj"],"otherPerformanceType":"","details":""}'

# apply <client address> <profile> [<token>] [<photo>] [<member photo>...] -- apply, as a client at that address, with
# PHOTO unless another file, or '' for no photo, is given, and a "memberPhoto" part for each file after it, where '' is
# an empty one.
apply() {
    local photo=()
    if [ -n "${4-$PHOTO}" ]; then photo=(--form "photo=@${4-$PHOTO}"); fi
    for file in "${@:5}"; do photo+=(--form "memberPhoto=@${file:-$EMPTY}"); done
    request --header "CF-Connecting-IP: $1" --form-string "artist=$2" --form-string "application=${APPLICATION}" \
        --form-string "turnstileToken=${3-$TURNSTILE_TOKEN}" --form-string acceptedTerms=true ${photo[@]+"${photo[@]}"} \
        "${BASE_URL}/api/applications"
}

echo "  an artist applies, and is added, as having added themselves"
apply 198.51.100.13 "$(profile Applicant applicant@integration.test)"
expect_status 200
expect_body_contains '{"ok":true}'

login 198.51.100.14 "$ADMIN_EMAIL" "$ADMIN_PASSWORD"
expect_status 200
cookie="$(session_cookie)"

request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
expect_status 200
artist="$(printf '%s' "$BODY" | sed -nE 's/.*"id":"([^"]*)","createdAt":"[^"]*","createdBy":null,"name":"Applicant".*/\1/p')"
[ -n "$artist" ] || { _show_body; fail "the artist who applied wasn't added, as having added themselves"; }

request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists/${artist}/photo"
expect_status 200
expect_header Content-Type 'image/jpeg'

request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/applications?artist=${artist}"
expect_status 200
expect_body_contains '"dates":["2027-03-12"]'
expect_body_contains '"createdBy":null'
[ -n "$(body_field receivedAt)" ] && [ "$(body_field receivedAt)" = "$(body_field createdAt)" ] || { _show_body; fail "expected the application to be received when it was created"; }

echo "  a photo that can't be read is refused, in French, saying whose it is, and nothing is stored"
photos="$(photos_on_disk)"
collective_photos="$(photos_on_disk collectives)"
apply 198.51.100.27 "$(profile Unreadable unreadable@integration.test)" "$TURNSTILE_TOKEN" "$CUT"
expect_status 400
expect_body_contains '"error":"La photo ne peut pas être lue : elle est endommagée, ou dépasse 100 millions de pixels."'
apply 198.51.100.27 "$(collective 'Illisible' illisible@integration.test "$(member Une),$(member Deux)")" "$TURNSTILE_TOKEN" "$PHOTO" "$PHOTO" "$CUT"
expect_status 400
expect_body_contains '"error":"Artiste 2 : La photo ne peut pas être lue'
[ "$(photos_on_disk)" = "$photos" ] && [ "$(photos_on_disk collectives)" = "$collective_photos" ] || fail "expected nothing to be stored"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
if printf '%s' "$BODY" | grep -Fq '"name":"Unreadable"'; then _show_body; fail "the artist whose photo can't be read was added"; fi

echo "  an artist applies without a photo, and is added without one"
photos="$(photos_on_disk)"
apply 198.51.100.22 "$(profile Photoless photoless@integration.test)" "$TURNSTILE_TOKEN" ''
expect_status 200
[ "$(photos_on_disk)" = "$photos" ] || fail "expected no photo to be stored"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
# The artist's links are an object, which comes before hasPhoto.
expect_body '"name":"Photoless"[^{]*\{[^}]*\}[^}]*"hasPhoto":false'

echo "  an artist who already exists, whatever the case of their email, can't apply again"
photos="$(photos_on_disk)"
apply 198.51.100.15 "$(profile 'Someone Else' Applicant@Integration.Test)" "$TURNSTILE_TOKEN" "$OTHER"
expect_status 409
expect_body_contains 'Un artiste est déjà inscrit avec cette adresse e-mail.'
[ "$(photos_on_disk)" = "$photos" ] || fail "expected the photo sent with the refused application to be deleted"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
if printf '%s' "$BODY" | grep -Fq 'Someone Else'; then _show_body; fail "applying again added another artist"; fi
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/applications?artist=${artist}"
[ "$(printf '%s' "$BODY" | grep -o "\"artistId\":\"${artist}\"" | wc -l)" -eq 1 ] || { _show_body; fail "expected the artist to still have 1 application"; }

echo "  a collective applies, and is added, with its artists, their profiles and photos, as having added itself"
photos="$(photos_on_disk)"
# Only the second artist has a photo.
apply 198.51.100.23 "$(collective 'Le Collectif' collectif@integration.test "$(member Une),$(member Deux)")" "$TURNSTILE_TOKEN" "$PHOTO" '' "$OTHER"
expect_status 200
[ "$(photos_on_disk)" = "$((photos + 1))" ] || fail "expected the photo of the collective's second artist to be stored"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/collectives"
expect_status 200
collective_id="$(printf '%s' "$BODY" | sed -nE 's/.*"id":"([^"]*)","createdAt":"[^"]*","createdBy":null,"name":"Le Collectif".*/\1/p')"
[ -n "$collective_id" ] || { _show_body; fail "the collective that applied wasn't added, as having added itself"; }
expect_body '"name":"Le Collectif","members":\[\{"id":"[^"]*","name":"Une"\},\{"id":"[^"]*","name":"Deux"\}\]'
expect_body_contains '"country":"CA","city":"Montréal","description":"Une description.","links":{"instagram":"collectif"},"email":"collectif@integration.test","phone":"514 555-0123"'
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/collectives/${collective_id}/photo"
expect_status 200
expect_header Content-Type 'image/jpeg'
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists?collective=${collective_id}"
expect_status 200
expect_body '"createdBy":null,"name":"Une","country":"FR","city":"Lyon","genres":\["techno","acid"\],"bio":"La bio de Une.","links":\{"soundcloud":"une"\},"email":null,"phone":""[^{]*"hasPhoto":false.*"createdBy":null,"name":"Deux",[^{]*\{[^}]*\}[^{]*"hasPhoto":true'
member_two="$(printf '%s' "$BODY" | sed -nE 's/.*"id":"([^"]*)","createdAt":"[^"]*","createdBy":null,"name":"Deux".*/\1/p')"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists/${member_two}/photo"
expect_status 200
expect_header Content-Type 'image/jpeg'
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/applications?collective=${collective_id}"
expect_status 200
expect_body_contains "\"artistId\":null,\"collectiveId\":\"${collective_id}\""
expect_body_contains '"createdBy":null'

echo "  an error about one of a collective's artists says which one"
apply 198.51.100.26 "$(collective 'Le Collectif' autre@integration.test "$(member Une),$(member Deux | sed 's/"city":"Lyon"/"city":""/')")"
expect_status 400
expect_body_contains '"error":"Artiste 2 : Indiquez la ville."'

echo "  a collective that already exists, whatever the case of its email, can't apply again, and nothing it sent is kept"
artist_photos="$(photos_on_disk)"
photos="$(photos_on_disk collectives)"
apply 198.51.100.24 "$(collective 'Un Autre' Collectif@Integration.Test "$(member Trois)")" "$TURNSTILE_TOKEN" "$OTHER" "$THIRD"
expect_status 409
expect_body_contains 'Un collectif est déjà inscrit avec cette adresse e-mail.'
[ "$(photos_on_disk collectives)" = "$photos" ] && [ "$(photos_on_disk)" = "$artist_photos" ] ||
    fail "expected the photos sent with the refused application to be deleted"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
if printf '%s' "$BODY" | grep -Fq '"name":"Trois"'; then _show_body; fail "the refused collective's artists were added"; fi

echo "  but a collective can have an artist's email"
apply 198.51.100.25 "$(collective 'Les Applicants' applicant@integration.test "$(member Quatre)")" "$TURNSTILE_TOKEN" ''
expect_status 200

# Like the other checks, this one leaves no collectives behind, which the collectives check counts.
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/collectives"
for id in $(printf '%s' "$BODY" | grep -oE '"id":"[^"]*","createdAt"' | cut -d'"' -f4); do
    request --header "Cookie: ${cookie}" --request DELETE "${BASE_URL}/api/admin/collectives/${id}"
    expect_status 200
done

echo "  of two artists applying with the same email at once, only one is added"
# The two requests may or may not reach the database at exactly the same time. Either way, one of them must be refused.
photos="$(photos_on_disk)"
statuses="$(for address in 198.51.100.18 198.51.100.19; do
    curl --silent --output /dev/null --write-out '%{http_code}\n' --header "CF-Connecting-IP: ${address}" \
        --form-string "artist=$(profile Simultaneous simultaneous@integration.test)" --form-string "application=${APPLICATION}" \
        --form-string "turnstileToken=${TURNSTILE_TOKEN}" --form-string acceptedTerms=true --form "photo=@${THIRD}" \
        "${BASE_URL}/api/applications" &
done | sort | tr '\n' ' ')"
[ "$statuses" = '200 409 ' ] || fail "expected one application to be accepted and the other refused, got: ${statuses}"
[ "$(photos_on_disk)" = "$((photos + 1))" ] || fail "expected only the photo of the artist who was added to be kept"
request --header "Cookie: ${cookie}" "${BASE_URL}/api/admin/artists"
[ "$(printf '%s' "$BODY" | grep -o '"name":"Simultaneous"' | wc -l)" -eq 1 ] || { _show_body; fail "expected a single artist to be added"; }

echo "  an application without a token is refused, in French"
apply 198.51.100.16 "$(profile Tokenless tokenless@integration.test)" ''
expect_status 400
expect_body_contains 'La vérification anti-robot a échoué.'

echo "  an artist can't leave out their city, which only the team can"
apply 198.51.100.16 "$(profile Cityless cityless@integration.test | sed 's/"city":"Montréal"/"city":""/')"
expect_status 400
expect_body_contains 'Indiquez la ville.'

echo "  applications are rate limited per CF-Connecting-IP"
# Invalid requests count towards the limit too, so these don't need a valid token.
for _ in 1 2 3 4 5; do
    request --header 'CF-Connecting-IP: 198.51.100.17' --request POST "${BASE_URL}/api/applications"
    expect_status 400
done
request --header 'CF-Connecting-IP: 198.51.100.17' --request POST "${BASE_URL}/api/applications"
expect_status 429
expect_body_contains 'Trop de candidatures'
