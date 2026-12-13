import { useRef } from 'react'
import { Link } from 'react-router'
import type { LinkProps } from 'react-router'
import { useTooltip } from './use-tooltip'

// A link that only shows a symbol, e.g. a set's "→", with a tooltip, `tip`, that says where it leads, while it's hovered
// with a mouse or has the keyboard's focus. Tapping it only follows it, and screen readers skip the tooltip, since the
// link's name says it.
export function TooltipLink({ tip, ...props }: LinkProps & { tip: string }) {
  const link = useRef<HTMLAnchorElement>(null)
  const tooltip = useTooltip([tip], link, { describes: false })
  return (
    <span {...tooltip.anchor}>
      <Link {...props} ref={link} />
      {tooltip.element}
    </span>
  )
}
