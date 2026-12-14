import { useImperativeHandle, useRef } from 'react'
import type { ButtonHTMLAttributes, MouseEvent, ReactNode, Ref } from 'react'
import { Link } from 'react-router'
import { useTooltip } from './use-tooltip'

// A button of the admin pages, which can have a tooltip, `tip`, a sentence per line, or be greyed out, `unavailable`
// saying why in its tooltip, or `busy`, for a moment, without one (see "Tooltips" and "Controls that can't be used" in
// docs/design/client/admin/layout.md). A greyed-out button is only aria-disabled, so that it keeps the focus, and its
// tooltip can be read. Clicking it does nothing, nor does Enter in the form it sends, which clicks it. Clicking a button
// with a tooltip does nothing either, except that tapping it toggles the tooltip, which is why only buttons that do
// nothing else when clicked have one.
export function Button({
  tip,
  unavailable,
  busy = false,
  type = 'button',
  disabled,
  onClick,
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  // The <button> itself, e.g. to focus it.
  ref?: Ref<HTMLButtonElement>
  tip?: string | readonly string[]
  // Why the button can't be used, or null when it can. It then ignores `disabled`, so that it keeps the focus and its
  // tooltip.
  unavailable?: string | null
  // Whether it can't be used for a moment, e.g. while a change is saved. It then ignores `disabled` too.
  busy?: boolean
}) {
  const lines = unavailable ? [unavailable] : typeof tip === 'string' ? [tip] : (tip ?? [])
  const greyed = !!unavailable || busy
  const button = useRef<HTMLButtonElement>(null)
  useImperativeHandle(ref, () => button.current!, [])
  const tooltip = useTooltip(lines, button)
  // Whether the click that comes is a tap, with a finger or a pen, rather than a mouse's click or the keyboard's.
  const tapping = useRef(false)

  const click = (event: MouseEvent<HTMLButtonElement>) => {
    if (!greyed && lines.length === 0) return onClick?.(event)
    event.preventDefault()
    if (tapping.current && lines.length > 0) tooltip.setPinned((pinned) => !pinned)
    tapping.current = false
  }
  // The same elements whether there's a tooltip or not, so that the button keeps the focus when it comes or goes.
  return (
    <span {...tooltip.anchor}>
      <button
        {...props}
        ref={button}
        type={type}
        disabled={greyed ? undefined : disabled}
        aria-disabled={greyed || undefined}
        aria-describedby={tooltip.describedBy}
        onPointerDown={(event) => (tapping.current = event.pointerType !== 'mouse')}
        onClick={click}
      />
      {tooltip.element}
    </span>
  )
}

// A link to `to` that looks like a button, named `label`, e.g. « nouvelle candidature », or a greyed-out Button in its
// place, `unavailable` saying why, e.g. for a role that can't use it.
export function ButtonLink({ to, label, unavailable }: { to: string; label: string; unavailable: string | null }) {
  if (unavailable) return <Button unavailable={unavailable}>{label}</Button>
  return (
    <Link to={to} className="admin-button">
      {label}
    </Link>
  )
}

// A button that's on or off, `pressed`, which clicking turns off or on, saying which to `onToggle` (see "Toggle buttons"
// in docs/design/client/admin/layout.md). Like any Button, it's greyed out, on or off, while `busy`, or `unavailable`.
export function ToggleButton({
  pressed,
  onToggle,
  busy,
  unavailable,
  children,
}: {
  pressed: boolean
  onToggle: (pressed: boolean) => void
  busy?: boolean
  unavailable?: string | null
  children: ReactNode
}) {
  return (
    <Button className="admin-toggle" aria-pressed={pressed} busy={busy} unavailable={unavailable} onClick={() => onToggle(!pressed)}>
      {children}
    </Button>
  )
}
