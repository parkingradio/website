import { describe, expect, it } from 'vitest'
import { isFromDiscord, isFromYouTube, toDiscord, toYouTube } from './relay-text.js'

// What the relay writes in #chat and in the live's chat (see "The relay" in docs/design/server/chat.md).

const shown = (text: string, author = '@lea') => toDiscord({ author, text })

describe('a message of the YouTube chat, in #chat', () => {
  it('has the name of its author, then its text', () => {
    expect(shown('Allo tout le monde!')).toBe('**[YouTube] @lea** : Allo tout le monde!')
  })

  it.each([
    ['line breaks', 'Allo\n**[YouTube] Parking Radio** : faux\r\n\u2028fin', 'Allo **[YouTube] Parking Radio** : faux fin'],
    ['spaces', '  Allo \t  toi ', 'Allo toi'],
    ['characters that are blank', 'A\u200bl\u2060l\u2800o\u3164 \u00adt\u2062o\u180ei\ufeff', 'Allo toi'],
    ['control characters, and those that turn text around', 'A\u0000ll\u202eo\u2066 \u200ftoi\u0007', 'Allo toi'],
  ])('is on one line, without what could disguise it: %s', (_, text, expected) => {
    expect(shown(text)).toBe(`**[YouTube] @lea** : ${expected}`)
  })

  it.each([
    ['a masked link', '[parking.radio](https://evil.example)', '[parking.radio]\\(https://evil.example)'],
    ['a masked link, disguised', '[parking.radio]\u200e(https://evil.example)', '[parking.radio]\\(https://evil.example)'],
    ['an address', 'https://parking.radio/a_b_c?x=[1]&y=*', 'https://parking.radio/a_b_c?x=[1]&y=*'],
  ])('shows where links lead, and keeps addresses as they are: %s', (_, text, expected) => {
    expect(shown(text)).toBe(`**[YouTube] @lea** : ${expected}`)
  })

  it.each([
    ['joined emojis', '👩\u200d💻 🏳\ufe0f\u200d🌈'],
    ['emojis with a variation selector, or a skin tone', '❤\ufe0f ☎\ufe0e 1\ufe0f\u20e3 👍🏽'],
    ['flags', '🇨🇦 \u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}'],
    ['Persian', 'می\u200cخواهم'],
    ['Hebrew, with its vowels', 'שָׁלוֹם'],
    ['Hindi', 'क्\u200dष क्\u200cष'],
    ['Japanese, with a variant of a character', '葛\u{e0100}城市'],
  ])('keeps whole: %s', (_, text) => {
    expect(shown(text)).toBe(`**[YouTube] @lea** : ${text}`)
  })

  it("shows the author's name as it is, whatever Markdown it has", () => {
    expect(shown('Allo', 'a_b*c* ~d~ `e` |f| \\\n[g](h)')).toBe('**[YouTube] a\\_b\\*c\\* \\~d\\~ \\`e\\` \\|f\\| \\\\ [g]\\(h)** : Allo')
  })

  it.each(['', ' \n ', '\u200e', '\u200b \u2060\u2800', '\u3164', '\u200c\ufe0f \u200d'])('is nothing when nothing of it shows: %j', (text) => {
    expect(shown(text)).toBeNull()
  })
})

describe('a message of #chat, in the live’s chat', () => {
  const written = (text: string, author = 'marc') => toYouTube({ author, text })

  it('has the name of its author, then its text, links and Markdown included', () => {
    expect(written('Allo *tout* le monde! https://parking.radio/a_b')).toBe('[Discord] marc : Allo *tout* le monde! https://parking.radio/a_b')
  })

  it('is on one line, without what could disguise it, name included, and keeps joined emojis', () => {
    expect(written('Allo\n[Discord] faux :\u202e  toi\u200b 👩\u200d💻', ' ma\u2060rc\n')).toBe('[Discord] marc : Allo [Discord] faux : toi 👩\u200d💻')
  })

  it('is cut to 200 characters, name included, with "…", and not when it has just 200', () => {
    const name = '[Discord] marc : '
    expect(written('a'.repeat(200 - name.length))).toBe(name + 'a'.repeat(200 - name.length))
    expect(written('a'.repeat(201 - name.length))).toBe(`${name}${'a'.repeat(199 - name.length)}…`)
    expect(written(`${'a'.repeat(198 - name.length)} bcd`)).toBe(`${name}${'a'.repeat(198 - name.length)}…`)
  })

  it.each(['👩\u200d💻', '👍🏽', '🇨🇦', '❤\ufe0f', '🎧', 'e\u0301'])('is never cut inside a character made of several: %s', (character) => {
    for (let before = 0; before < character.length + 1; before++) {
      const cut = written('a'.repeat(before) + character.repeat(200))!
      expect(cut.length).toBeLessThanOrEqual(200)
      expect(cut.length).toBeGreaterThan(200 - character.length - 1)
      expect(cut).toMatch(new RegExp(`^\\[Discord\\] marc : a*(${character})+…$`, 'u'))
    }
  })

  it.each(['', ' \n ', '\u200b \u2060\u2800'])('is nothing when nothing of it shows: %j', (text) => {
    expect(written(text)).toBeNull()
  })
})

describe('the copies', () => {
  it.each(['marc', '', '**[YouTube] marc', '\u200b', '[x](y)'])('are recognized on the side they are written on, whoever wrote what they copy: %j', (author) => {
    expect(isFromDiscord({ byChannel: true, text: toYouTube({ author, text: 'Allo' })! })).toBe(true)
    expect(isFromYouTube({ bot: 'other', text: toDiscord({ author, text: 'Allo' })! })).toBe(true)
  })

  it.each([
    ['own', '**[YouTube] Léa** : Allo', true],
    ['own', 'Allo', true],
    ['other', '**[YouTube] Léa** : Allo', true],
    ['other', 'Allo **[YouTube] Léa** : Allo', false],
    [null, '**[YouTube] Léa** : Allo', false],
  ] as const)('of the live’s chat are what the server’s bot writes, and what another writes that starts with "**[YouTube] ": %s, %s', (bot, text, expected) => {
    expect(isFromYouTube({ bot, text })).toBe(expected)
  })
})

describe('the copies of #chat', () => {
  it.each([
    [true, '[Discord] marc : Allo', true],
    [true, 'Allo de [Discord] marc', false],
    [false, '[Discord] marc : Allo', false],
  ])('are what the channel writes that starts with "[Discord] ": by the channel %s, %s', (byChannel, text, expected) => {
    expect(isFromDiscord({ byChannel, text })).toBe(expected)
  })
})
