import type { ReactNode } from 'react'

// What the pages that are a column of text share, e.g. the privacy policy and the terms of use, whose root has the
// `text-page` class of text-page.css.

const CONTACT = 'contact@parking.radio'

// The address that questions and requests go to, as a link that writes to it.
export const Contact = () => <a href={`mailto:${CONTACT}`}>{CONTACT}</a>

// A link to another site, which opens in a new tab.
export function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  )
}
