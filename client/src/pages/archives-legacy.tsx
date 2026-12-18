import { IframeEmbed } from '../iframe-embed'

// Archives as it was before the `nouvelles-archives` feature flag, which it shows while the flag is off (see
// docs/design/client/archives-legacy.md): SoundCloud's player for the account. Retiring the flag takes deleting it, along
// with its tests.

const SOUNDCLOUD_URL =
  'https://w.soundcloud.com/player/?url=https://soundcloud.com/parkingdotradio&visual=false&buying=false&liking=true&download=false&sharing=true&show_comments=true&show_playcount=true&show_teaser=true&show_user=false&hide_related=true&show_reposts=true&callback=true'

export function ArchivesLegacy() {
  return <IframeEmbed src={SOUNDCLOUD_URL} title="Parking Radio Archives" allow="autoplay" />
}
