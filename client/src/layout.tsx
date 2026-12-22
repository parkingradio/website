import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { useEnvironmentStamp, useFeature } from './config-context'
import { DRAWER_SCREENS, DrawerContext } from './drawer-context'
import type { DrawerBadge, DrawerControls } from './drawer-context'
import { NavigationBar } from './navigation-bar'
import { NavigationBarLegacy } from './navigation-bar-legacy'
import { PlayerProvider } from './player/player'
import { PlayerBar } from './player/player-bar'
import { useMediaQuery } from './use-media-query'
import { PictureProvider } from './video/picture-provider'
import './layout.css'

// Every page's title, as in index.html, which shows it until the app knows whether to put the environment first.
const TITLE = 'parking.radio'

// Another page opens at its top. Not when going back or forward, where the browser puts the page back where it was, nor
// when only the query changes, like the admin lists' search. It comes before the pages, so that it's done before what
// they show is measured, e.g. the home page's box for the radio's picture (see PictureProvider).
function ScrollToTop() {
  const { pathname } = useLocation()
  const navigationType = useNavigationType()
  const shownPath = useRef(pathname)
  useLayoutEffect(() => {
    if (pathname === shownPath.current) return
    shownPath.current = pathname
    if (navigationType !== 'POP') window.scrollTo(0, 0)
  }, [pathname, navigationType])
  return null
}

export function Layout() {
  const location = useLocation()
  const menuButton = useRef<HTMLButtonElement>(null)
  const menuLinks = useRef<HTMLDivElement>(null)
  const stamp = useEnvironmentStamp()
  // Which navigation bar to show (see "Navigation bar" in docs/design/client/architecture.md): until that's known, an
  // empty one.
  const nouveauMenu = useFeature('nouveau-menu')

  // Outside production, the tab's title starts with the environment, since it's what shows of a tab among others.
  useEffect(() => {
    document.title = stamp ? `[${stamp}] ${TITLE}` : TITLE
  }, [stamp])

  // On narrow screens the links collapse into a menu. Remembering which location the menu was opened
  // at (rather than a plain boolean) closes it on any navigation, including the browser's back button.
  // It's forgotten right then, so that going back to that location later doesn't open the menu again.
  const [menuOpenedAt, setMenuOpenedAt] = useState<string | null>(null)
  const menuOpen = menuOpenedAt === location.key
  if (menuOpenedAt !== null && !menuOpen) setMenuOpenedAt(null)
  const closeMenu = useCallback(() => setMenuOpenedAt(null), [])

  // A window widened past the narrow screens closes it, since its links are then in the bar. Only when the screens change,
  // so that the menu still opens where they can't be told, e.g. without matchMedia.
  const narrow = useMediaQuery(DRAWER_SCREENS)
  const [wasNarrow, setWasNarrow] = useState(narrow)
  if (narrow !== wasNarrow) {
    setWasNarrow(narrow)
    if (!narrow) setMenuOpenedAt(null)
  }

  // The menu opens at its top, wherever it was left scrolled to. Escape closes it wherever the focus is: WebKit leaves it
  // on the page when the button is clicked. Not when Escape was for something else, e.g. a search field's list.
  useEffect(() => {
    if (!menuOpen) return
    menuLinks.current!.scrollTop = 0
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      closeMenu()
      menuButton.current?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [menuOpen, closeMenu])

  // What the pages add to the menu on narrow screens (see drawer-context.ts).
  const [place, setPlace] = useState<HTMLElement | null>(null)
  const [badge, setBadge] = useState<DrawerBadge | null>(null)
  const drawer = useMemo(() => ({ place, setBadge, close: closeMenu }), [place, closeMenu])
  const controls: DrawerControls = {
    open: menuOpen,
    toggle: () => setMenuOpenedAt(menuOpen ? null : location.key),
    close: closeMenu,
    badge: menuOpen ? null : badge,
    button: menuButton,
    links: menuLinks,
    setPlace,
  }

  return (
    // The player sits above the pages, so that it keeps playing from one page to the next.
    <PlayerProvider>
      <ScrollToTop />
      <div className="layout">
        {nouveauMenu === undefined ? (
          <div className="navbar" aria-hidden="true" />
        ) : nouveauMenu ? (
          <NavigationBar drawer={controls} stamp={stamp} />
        ) : (
          <NavigationBarLegacy drawer={controls} stamp={stamp} />
        )}
        {/* Everything under the navigation bar, which the full-screen menu covers: neither the keyboard nor screen
            readers reach it while it's open. It's always there, whatever the bar, since PictureProvider must never be
            made again. */}
        <div className="layout-content" inert={nouveauMenu === true && menuOpen}>
          {/* The radio's picture comes after the page, and before the player's bar, so that it's drawn between them. */}
          <PictureProvider bar={<PlayerBar />}>
            <main className="page">
              <DrawerContext value={drawer}>
                <Outlet />
              </DrawerContext>
            </main>
            {/* Under every page, the privacy policy, which isn't one of the places the navigation bar takes visitors to. */}
            <footer className="footer">
              <NavLink to="/confidentialite">confidentialité</NavLink>
            </footer>
          </PictureProvider>
        </div>
      </div>
    </PlayerProvider>
  )
}
