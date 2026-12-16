import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ArchivesLegacy } from './archives-legacy'

// Archives as it was, which shows while the `nouvelles-archives` flag is off (see docs/design/client/archives-legacy.md).
// Which version shows, and what shows until the page knows, is tested with the new page, in archives.test.tsx.

describe('Archives (legacy)', () => {
  it('embeds the SoundCloud player for the parkingdotradio account', () => {
    render(<ArchivesLegacy />)
    expect(screen.getByTitle('Parking Radio Archives')).toHaveAttribute(
      'src',
      'https://w.soundcloud.com/player/?url=https://soundcloud.com/parkingdotradio&visual=false&buying=false&liking=true&download=false&sharing=true&show_comments=true&show_playcount=true&show_teaser=true&show_user=false&hide_related=true&show_reposts=true&callback=true',
    )
  })
})
