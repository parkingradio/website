import { describe, expect, it } from 'vitest'
import { isFromDiscord, toDiscord } from './relay-text.js'

// What the relay writes in #chat (see "The relay" in docs/design/server/chat.md).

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

describe("parking.relay's copies of #chat", () => {
  it.each([
    [true, '[Discord] marc : Allo', true],
    [true, 'Allo de [Discord] marc', false],
    [false, '[Discord] marc : Allo', false],
  ])('are what the channel writes that starts with "[Discord] ": by the channel %s, %s', (byChannel, text, expected) => {
    expect(isFromDiscord({ byChannel, text })).toBe(expected)
  })
})
