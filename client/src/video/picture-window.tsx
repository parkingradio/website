import { useRef, useState } from 'react'
import type { CSSProperties, PointerEvent, RefObject } from 'react'
import { GripIcon } from '../grip-icon'
import { draggedTo, savePosition } from './floating-position'
import type { FloatingPosition } from './floating-position'
import './picture.css'

type PictureWindowProps = {
  container: RefObject<HTMLDivElement | null>
  frame: RefObject<HTMLDivElement | null>
  // Whether YouTube's player is shown, and then whether it's docked, laid over the home page's box, rather than floating.
  shown: boolean
  docked: boolean
  // Where YouTube's player waits unseen while it isn't shown, if it does: laid over the home page's box, or during a live
  // without it, where it floats.
  parked: 'docked' | 'floating' | null
  // What screen readers name it while it floats, and its « × », which calls `onClose`.
  label: string
  closeLabel: string
  onClose: () => void
  // Where it floats, which dragging it changes, once it's let go of.
  position: FloatingPosition
  onPosition: (position: FloatingPosition) => void
}

// Where a drag started: the pointer, where the picture was, its box and the room it has, and where it's dragged to.
type Drag = { pointerId: number; x: number; y: number; from: FloatingPosition; box: DOMRect; room: DOMRect; to: FloatingPosition }

/** YouTube's player, laid over the home page's box, or floating, under a bar that drags it and has its « × ». */
export function PictureWindow({ container, frame, shown, docked, parked, label, closeLabel, onClose, position, onPosition }: PictureWindowProps) {
  const floating = shown && !docked
  // Where it's dragged to, while it is.
  const [dragged, setDragged] = useState<FloatingPosition | null>(null)
  const { x, y } = dragged ?? position
  const drag = useRef<Drag | null>(null)
  const room = useRef<HTMLDivElement>(null)

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return
    event.preventDefault()
    drag.current = {
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      from: position,
      box: container.current!.getBoundingClientRect(),
      room: room.current!.getBoundingClientRect(),
      to: position,
    }
    // So that the moves still come to the bar once the pointer is over YouTube's player, or outside the window.
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // E.g. a pointer that's already up.
    }
    setDragged(position)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointerId) return
    const { box } = current
    const moved = { left: box.left + event.clientX - current.x, top: box.top + event.clientY - current.y, width: box.width, height: box.height }
    current.to = draggedTo(current.from, moved, current.room)
    setDragged(current.to)
  }
  const onDragEnd = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || event.pointerId !== current.pointerId) return
    drag.current = null
    setDragged(null)
    onPosition(current.to)
    savePosition(current.to)
  }

  const className = [
    'picture',
    (docked || parked === 'docked') && 'docked',
    parked && 'idle',
    (floating || parked === 'floating') && 'floating',
    dragged && 'dragging',
  ]
    .filter(Boolean)
    .join(' ')
  return (
    <>
      {/* Neither YouTube's player nor what holds it may ever change place among the elements, nor be made again, e.g.
          with another key or another element in their place, or YouTube's player would load again: from docked to
          floating, only their attributes change. */}
      <div
        ref={container}
        className={className}
        hidden={!shown && !parked}
        role={floating ? 'region' : undefined}
        aria-label={floating ? label : undefined}
        style={{ '--x': x, '--y': y } as CSSProperties}
      >
        <div
          className="picture-bar"
          hidden={!floating}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onDragEnd}
          onPointerCancel={onDragEnd}
          // Not when what the pointer went down on loses it to the bar, as a finger's pointer is captured by it at first.
          onLostPointerCapture={(event) => event.target === event.currentTarget && onDragEnd(event)}
        >
          <GripIcon className="picture-grip" />
          <button type="button" className="picture-close" aria-label={closeLabel} onClick={onClose}>
            <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
              <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </div>
        {/* YouTube's player goes in it (see FramedPlayer), which React leaves to it. */}
        <div ref={frame} className="youtube-frame" />
      </div>
      <div ref={room} className="picture-room" aria-hidden="true" />
    </>
  )
}
