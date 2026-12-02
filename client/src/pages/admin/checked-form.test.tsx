import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { leaving } from './checked-form'

describe('leaving', () => {
  it('calls onLeave after a click elsewhere, once the focus went to the page, not during it', async () => {
    const onLeave = vi.fn()
    render(
      <>
        <fieldset onBlur={leaving(onLeave)}>
          <input aria-label="champ" />
        </fieldset>
        <input type="checkbox" aria-label="ailleurs" />
      </>,
    )
    const field = screen.getByLabelText('champ')

    // As in Safari, which doesn't focus a checkbox that's clicked: the focus goes to the page, then the click lands.
    act(() => field.focus())
    act(() => field.blur())
    fireEvent.click(screen.getByLabelText('ailleurs'))
    // Not even after the click's microtasks, e.g. React's rendering, which a browser runs between the click's listeners.
    await Promise.resolve()
    expect(onLeave).not.toHaveBeenCalled()
    await new Promise((resolve) => setTimeout(resolve))
    expect(onLeave).toHaveBeenCalledOnce()
  })
})
