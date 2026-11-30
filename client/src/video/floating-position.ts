import { recall, remember } from '../remembered'

// Where the floating picture is on the screen (see "The floating picture" in docs/design/client/home.md): how far along
// the room it's left, from 0 to 1, across, from the left, and down, from the top, so that it stays in the same place
// relative to the screen when the window changes size. The room is the screen but its edges and the bars (see
// .picture-room in picture.css). The browser remembers it for the next visit.
export type FloatingPosition = { x: number; y: number }

const STORAGE_KEY = 'parking-picture-position'
// At the bottom right, above the player's bar.
const BOTTOM_RIGHT: FloatingPosition = { x: 1, y: 1 }

type Rect = { left: number; top: number; width: number; height: number }

const isFraction = (value: unknown): value is number => typeof value === 'number' && value >= 0 && value <= 1
const clamped = (value: number) => Math.min(1, Math.max(0, value))

/** Where the browser remembers the picture was put, or the bottom right. */
export function loadPosition(): FloatingPosition {
  const saved = recall(STORAGE_KEY, (saved) => {
    const { x, y } = (saved ?? {}) as Partial<FloatingPosition>
    return isFraction(x) && isFraction(y) ? { x, y } : null
  })
  return saved ?? BOTTOM_RIGHT
}

export function savePosition(position: FloatingPosition) {
  remember(STORAGE_KEY, position)
}

/**
 * Where the picture is once it's dragged so that its box is at `box`, within `room`, as far as it can go: it stays in
 * the room. Along a side that leaves it no room, e.g. across a phone that it takes the whole width of, it stays where it
 * was, at `from`.
 */
export function draggedTo(from: FloatingPosition, box: Rect, room: Rect): FloatingPosition {
  const along = (start: number, size: number, roomStart: number, roomSize: number, was: number) =>
    roomSize > size ? clamped((start - roomStart) / (roomSize - size)) : was
  return {
    x: along(box.left, box.width, room.left, room.width, from.x),
    y: along(box.top, box.height, room.top, room.height, from.y),
  }
}
