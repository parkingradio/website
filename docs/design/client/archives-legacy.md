# Archives (legacy)

The version of [Archives](archives.md) shown while the `nouvelles-archives` feature flag is off (see
[Features](../server/features.md)). Until it knows whether the flag is on, the page only says that it's loading (see
[Archives](archives.md)).

It embeds the SoundCloud player widget for the `parkingdotradio` account
(`https://w.soundcloud.com/player/?url=https://soundcloud.com/parkingdotradio&visual=false&buying=false&liking=true&download=false&sharing=true&show_comments=true&show_playcount=true&show_teaser=true&show_user=false&hide_related=true&show_reposts=true&callback=true`)
as an iframe, which fills the page, and lists the account's tracks (title, date, play count) and lets visitors play them
directly. SoundCloud handles playback and hosting entirely; this page is just a thin wrapper around the embed. So it
still lists the tracks of unlisted sets (see [Unlisted sets, in Sessions](../server/sessions.md#unlisted-sets)).

## Endpoints

None.
