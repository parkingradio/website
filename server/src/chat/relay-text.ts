// What the relay writes in #chat (see "The relay" in docs/design/server/chat.md).

// What parking.relay, the script that the relay replaces, starts its copies of #chat with, in the live's chat.
const FROM_DISCORD = '[Discord] '

// Whether a message of a live's chat is parking.relay's copy of one of #chat, which it writes as the channel.
export const isFromDiscord = ({ byChannel, text }: { byChannel: boolean; text: string }) => byChannel && text.startsWith(FROM_DISCORD)

// What's removed: control characters but line breaks and tabs, which are spaces, U+2800, which is blank, and those that
// Unicode says are shown as nothing, e.g. zero-width spaces, soft hyphens, fillers, and the marks that change the direction
// of the text around them. Of these, those that change how the characters next to them look are kept: U+200D, which joins
// emojis, U+200C, which keeps letters apart, as Persian's spelling needs, variation selectors, and the tags that make the
// flags of e.g. Scotland.
const INVISIBLE = /(?!\s)\p{Cc}|\u2800|(?![\p{Join_Control}\p{Variation_Selector}\u{e0020}-\u{e007f}])\p{Default_Ignorable_Code_Point}/gu
// A character that shows, unlike those kept above on their own.
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}]/u

// `text` on a single line, so that it can't pass for several messages, without what could disguise it.
const oneLine = (text: string) => text.replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()

// Discord's Markdown for `text`, as it is but for masked links, "[text](address)", which show as they're written, with
// their address. The rest of its Markdown stays, since escaping it would break addresses.
const withoutMaskedLinks = (text: string) => text.replaceAll('](', ']\\(')

const escapeMarkdown = (text: string) => text.replace(/[\\*_~`|]/g, '\\$&')

// What a message of a live's chat, `text`, of `author`, is in #chat, in Discord's Markdown, or null when there's nothing to
// show of it.
export function toDiscord({ author, text }: { author: string; text: string }): string | null {
  const shown = oneLine(text)
  return VISIBLE.test(shown) ? `**[YouTube] ${withoutMaskedLinks(escapeMarkdown(oneLine(author)))}** : ${withoutMaskedLinks(shown)}` : null
}
