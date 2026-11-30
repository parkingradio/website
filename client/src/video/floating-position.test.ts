import { beforeEach, describe, expect, it, vi } from 'vitest'
import { draggedTo, loadPosition, savePosition } from './floating-position'

// A room of 1000 px by 500 px, from (8, 63), for a picture of 356 px by 228 px.
const ROOM = { left: 8, top: 63, width: 1000, height: 500 }
const box = (left: number, top: number) => ({ left, top, width: 356, height: 228 })

describe('the floating picture’s position', () => {
  beforeEach(() => localStorage.clear())

  it('is at the bottom right until it’s put elsewhere, which the browser remembers', () => {
    expect(loadPosition()).toEqual({ x: 1, y: 1 })
    savePosition({ x: 0.25, y: 0 })
    expect(loadPosition()).toEqual({ x: 0.25, y: 0 })
  })

  it('is at the bottom right when what the browser remembers isn’t a position, or it can’t remember', () => {
    for (const saved of ['{"x":2,"y":0}', '{"x":0.5}', '[]', 'nope']) {
      localStorage.setItem('parking-picture-position', saved)
      expect(loadPosition()).toEqual({ x: 1, y: 1 })
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('denied')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('denied')
    })
    expect(() => savePosition({ x: 0, y: 0 })).not.toThrow()
    expect(loadPosition()).toEqual({ x: 1, y: 1 })
  })

  it('is how far along the room it’s dragged, and stays in it', () => {
    const from = { x: 1, y: 1 }
    expect(draggedTo(from, box(8, 63), ROOM)).toEqual({ x: 0, y: 0 })
    expect(draggedTo(from, box(8 + 322, 63 + 136), ROOM)).toEqual({ x: 0.5, y: 0.5 })
    expect(draggedTo(from, box(-500, 2000), ROOM)).toEqual({ x: 0, y: 1 })
  })

  it('stays where it was along a side that leaves it no room, e.g. across a phone that it takes the whole width of', () => {
    expect(draggedTo({ x: 0.3, y: 1 }, box(40, 63), { ...ROOM, width: 356 })).toEqual({ x: 0.3, y: 0 })
  })
})
