import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigationType } from 'react-router'
import { useAssetUrl, useEnvironmentStamp } from './config-context'
import { DrawerContext } from './drawer-context'
import type { DrawerBadge } from './drawer-context'
import { PlayerProvider } from './player/player'
import { PlayerBar } from './player/player-bar'
import { PictureProvider } from './video/picture-provider'
import './layout.css'

const MERCH_URL = 'https://parkingdotradio.bigcartel.com'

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
  const assetUrl = useAssetUrl()
  const location = useLocation()
  const menuButton = useRef<HTMLButtonElement>(null)
  const menuLinks = useRef<HTMLDivElement>(null)
  const stamp = useEnvironmentStamp()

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
  const shownBadge = menuOpen ? null : badge

  return (
    // The player sits above the pages, so that it keeps playing from one page to the next.
    <PlayerProvider>
      <ScrollToTop />
      <div className="layout">
        <nav className={menuOpen ? 'navbar menu-open' : 'navbar'}>
          <button
            ref={menuButton}
            type="button"
            className="menu-button"
            aria-label={shownBadge ? `menu, ${shownBadge.label}` : 'menu'}
            aria-expanded={menuOpen}
            aria-controls="nav-links"
            onClick={() => setMenuOpenedAt(menuOpen ? null : location.key)}
          >
            <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden="true">
              <path
                d={menuOpen ? 'M5 5l14 14M19 5L5 19' : 'M3 6h18M3 12h18M3 18h18'}
                stroke="currentColor"
                strokeWidth={2}
              />
            </svg>
            {shownBadge && <span className="count-badge">{shownBadge.count}</span>}
          </button>
          {/* The environment's stamp is at the logo's corner, outside the link, so that it doesn't change its name. */}
          <div className="navbar-logo">
            <NavLink to="/" end className="logo">
              <img src={assetUrl('p_3d_spin.gif')} alt="parking.radio" width={36} height={36} />
            </NavLink>
            {stamp && <span className="environment-stamp">{stamp}</span>}
          </div>
          <div ref={menuLinks} id="nav-links" className="nav-links">
            <div ref={setPlace} className="drawer-place" />
            <NavLink to="/" end>
              parking.radio
            </NavLink>
            <NavLink to="/archives">archives</NavLink>
            <NavLink to="/programmation">programmation</NavLink>
            <NavLink to="/synth-meetups">synth meetups</NavLink>
            <NavLink to="/appliquer">appliquer</NavLink>
            <NavLink to="/contribuer">contribuer</NavLink>
            {/* Opens in a new tab without navigating, so it has to close the menu itself. */}
            <a href={MERCH_URL} target="_blank" rel="noreferrer" onClick={closeMenu}>
              merch
            </a>
          </div>
          {/* Dims the page while the menu is open, so tapping anywhere outside the menu closes it
              (including over iframes, which would swallow a document-level click listener's events). */}
          <div className="menu-backdrop" aria-hidden="true" onClick={closeMenu} />
        </nav>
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
    </PlayerProvider>
  )
}
