import type { FocusEvent } from 'react'

// Brings what the keyboard focuses in a row, or the card it's in, whole into view, clear of the row's fades: browsers can
// leave it partly past the edge. It goes to the row's start, where the cards stop, since the row would be pulled back from
// anywhere else (see its scroll-snap-type), and at once, since WebKit's own smooth scroll to it would take over. To be
// given as the row's `onFocus`. Not for what's clicked, which would move from under the pointer.
export function revealFocused({ currentTarget: row, target }: FocusEvent<HTMLElement>) {
  if (!target.matches(':focus-visible')) return
  const item = target.closest('li') ?? target
  const [edges, box] = [row, item].map((element) => element.getBoundingClientRect())
  const padding = parseFloat(getComputedStyle(row).scrollPaddingLeft)
  if (box.left >= edges.left + padding - 1 && box.right <= edges.right - padding + 1) return
  // jsdom has no scrollIntoView.
  item.scrollIntoView?.({ behavior: 'instant', block: 'nearest', inline: 'start' })
}
