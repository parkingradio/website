import { createContext } from 'react'

// The screens whose navigation links are in the drawer, as layout.css has it.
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
