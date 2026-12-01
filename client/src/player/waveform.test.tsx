import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Waveform } from './waveform'

// The shape the waveform of track `id` draws.
function shapeOf(id: string) {
  const { container, unmount } = render(<Waveform trackId={id} moving />)
  const shape = container.querySelector('path')!.getAttribute('d')
  unmount()
  return shape
}

describe('Waveform', () => {
  it('draws a shape of its own for each track, always the same for the same track', () => {
    expect(shapeOf('aurore')).toBe(shapeOf('aurore'))
    expect(shapeOf('aurore')).not.toBe(shapeOf('brume'))
  })
})
