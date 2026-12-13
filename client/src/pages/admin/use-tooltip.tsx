import { Fragment, useId, useLayoutEffect, useRef, useState } from 'react'
import type { FocusEvent, PointerEvent, RefObject } from 'react'

// The tooltip of `control`, `lines`, a sentence per line, if it has one (see "Tooltips" in
// docs/design/client/admin/layout.md). The control and its tooltip go in the span that `anchor` goes on. The tooltip
// shows while a mouse hovers either, while the control has the keyboard's focus, and while it's pinned (`setPinned`),
// e.g. once tapped, until something else is tapped, or the focus leaves the control. Escape hides it. With `describes`,
// it's the control's description for screen readers, which `describedBy` gives the control, and otherwise they skip it.
export function useTooltip(lines: readonly string[], control: RefObject<HTMLElement | null>, { describes = true } = {}) {
  const id = useId()
  const anchor = useRef<HTMLSpanElement>(null)
  const tooltip = useRef<HTMLSpanElement>(null)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const [pinned, setPinned] = useState(false)
  const shown = lines.length > 0 && (hovered || focused || pinned)
  // What it says, which changes its size, and so where it goes.
  const text = lines.join('\n')

  useLayoutEffect(() => {
    if (!shown) return
    // Under the control, without a gap, so that the pointer can move onto it, or above it when there's no room below,
    // within the page's width, less a 16px gutter on each side.
    const place = () => {
      const { top, bottom, left } = control.current!.getBoundingClientRect()
      const { offsetWidth: width, offsetHeight: height, style } = tooltip.current!
      const { clientWidth, clientHeight } = document.documentElement
      style.top = `${bottom + height <= clientHeight || top < height ? bottom : top - height}px`
      style.left = `${Math.max(16, Math.min(left, clientWidth - 16 - width))}px`
    }
    place()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setHovered(false)
      setFocused(false)
      setPinned(false)
    }
    // Tapping something else hides it, since tapping a control doesn't focus it in every browser. A tap on the control
    // or its tooltip is left to its click: the control's can toggle it, and the tooltip's hides it once the tap is
    // over, since hiding it as the tap starts would let the tap land on what's under it.
    const onPointerDown = (event: Event) => {
      if (!anchor.current!.contains(event.target as Node)) setPinned(false)
    }
    const controller = new AbortController()
    const { signal } = controller
    // It follows the control as the page scrolls, and so does any table that overflows, whose scrolling doesn't bubble.
    window.addEventListener('scroll', place, { capture: true, signal })
    window.addEventListener('resize', place, { signal })
    document.addEventListener('keydown', onKeyDown, { signal })
    document.addEventListener('pointerdown', onPointerDown, { signal })
    return () => controller.abort()
  }, [shown, text, control])

  // Only a mouse hovers: touch screens send pointer events too, as a tap starts.
  const hover = (hovered: boolean) => (event: PointerEvent) => {
    if (event.pointerType === 'mouse') setHovered(hovered)
  }
  return {
    setPinned,
    anchor: {
      ref: anchor,
      onPointerEnter: hover(true),
      onPointerLeave: hover(false),
      // The control's, which bubble. Only the keyboard's focus shows it, since browsers also focus a control when it's
      // clicked or tapped.
      onFocus: (event: FocusEvent) => setFocused((event.target as Element).matches(':focus-visible')),
      onBlur: () => {
        setFocused(false)
        setPinned(false)
      },
    },
    describedBy: describes && lines.length > 0 ? id : undefined,
    element: lines.length > 0 && (
      // Hidden rather than left out, so that it can be the control's description for screen readers, where a space
      // keeps the lines' sentences apart.
      <span
        ref={tooltip}
        id={id}
        role="tooltip"
        className="admin-tooltip"
        hidden={!shown}
        aria-hidden={describes ? undefined : true}
        onClick={() => setPinned(false)}
      >
        {lines.map((line, i) => (
          <Fragment key={i}>
            {i > 0 && ' '}
            <span>{line}</span>
          </Fragment>
        ))}
      </span>
    ),
  }
}
