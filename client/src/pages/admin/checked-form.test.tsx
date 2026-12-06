import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { Combobox } from '../../combobox'
import { changedFields, leaving, useCheckedForm } from './checked-form'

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

describe('useCheckedForm', () => {
  // A form with a search field that can be left empty.
  function Form({ send }: { send: () => Promise<null> }) {
    const [pick, setPick] = useState<string | null>(null)
    const { form, submit, shown, leave, unpicked } = useCheckedForm<'pick'>({}, { pick: pick === null }, send)
    return (
      <form ref={form} onSubmit={submit} noValidate>
        <Combobox
          id="pick"
          options={[{ key: 'a', label: 'Aurore' }]}
          selected={pick}
          onSelect={setPick}
          onBlur={leave('pick')}
          onUnpicked={(isUnpicked) => unpicked('pick')(isUnpicked ? 'Choisissez dans la liste.' : null)}
        />
        <p role="alert">{shown('pick')}</p>
        <button>envoyer</button>
      </form>
    )
  }

  it("shows a search field's error once it's left with what's typed but not picked, even empty, and doesn't send", () => {
    const send = vi.fn(async () => null)
    render(<Form send={send} />)
    const field = screen.getByRole('combobox')
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'zz' } })
    act(() => field.blur())
    expect(screen.getByRole('alert')).toHaveTextContent('Choisissez dans la liste.')

    fireEvent.click(screen.getByRole('button', { name: 'envoyer' }))
    expect(send).not.toHaveBeenCalled()
    expect(field).toHaveFocus()

    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    fireEvent.click(screen.getByRole('button', { name: 'envoyer' }))
    expect(send).toHaveBeenCalledOnce()
  })
})

describe('changedFields', () => {
  const unchanged = { name: 'Ondes', links: { instagram: 'ondes.qc' }, members: [{ id: 'a' }, { id: 'b' }], email: null as string | null }

  it('gives null when nothing changed', () => {
    expect(changedFields({ ...unchanged, links: { instagram: 'ondes.qc' } }, unchanged)).toBeNull()
  })

  it('gives only the fields that changed, a list whose order changed included', () => {
    expect(changedFields<typeof unchanged>({ ...unchanged, email: 'ondes@example.com', members: [{ id: 'b' }, { id: 'a' }] }, unchanged)).toEqual({
      email: 'ondes@example.com',
      members: [{ id: 'b' }, { id: 'a' }],
    })
  })

  it('never gives a field that is undefined, and gives every other one when what it changes from is not known', () => {
    const fields = { name: 'Ondes', receivedAt: undefined as string | undefined }
    expect(changedFields(fields, { name: 'Ondes' })).toBeNull()
    expect(changedFields({ ...fields, receivedAt: '2026-03-28T00:00-04:00' }, { name: 'Ondes' })).toEqual({ receivedAt: '2026-03-28T00:00-04:00' })
    expect(changedFields(fields, undefined)).toEqual({ name: 'Ondes' })
  })
})
