import { createContext } from 'react'
import type { RefObject } from 'react'

// The drawer is where the navigation links go on narrow screens, behind the navigation bar's menu button, whichever the
// bar: the full-screen menu (navigation-bar.tsx) or the legacy bar's drawer (navigation-bar-legacy.tsx). These are the
// screens it's on, as navigation-bar.css and navigation-bar-legacy.css have them.
export const DRAWER_SCREENS = '(max-width: 900px)'

// A number, and what screen readers read for it, e.g. "2 conflits".
export type DrawerBadge = { count: number; label: string }

// What the layout gives the pages to add to its drawer, e.g. for the admin pages' menu, whose code the public pages don't
// load.
export type Drawer = {
  // Where it goes, above the navigation links, with a portal, once it's there.
  place: HTMLElement | null
  // The badge on the button that opens the drawer.
  setBadge: (badge: DrawerBadge | null) => void
  close: () => void
}

// Nothing outside the layout, e.g. in tests of a page alone.
export const DrawerContext = createContext<Drawer>({ place: null, setBadge: () => {}, close: () => {} })

// What the layout gives the navigation bar, either one, to show the drawer: whether it's open, the badge its button shows
// (none while it's open), and where its button, its links and the pages' place (see Drawer) are.
export type DrawerControls = {
  open: boolean
  toggle: () => void
  close: () => void
  badge: DrawerBadge | null
  button: RefObject<HTMLButtonElement | null>
  links: RefObject<HTMLDivElement | null>
  setPlace: (place: HTMLElement | null) => void
}
