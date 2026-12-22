import { NavLink } from 'react-router'
import { useAssetUrl } from './config-context'
import type { DrawerControls } from './drawer-context'
import { MERCH_URL, PAGES } from './navigation-links'
import './navigation-bar-legacy.css'

// The navigation bar while the `nouveau-menu` flag is off (see docs/design/client/navigation-bar-legacy.md): the logo on
// the left and the links on the right, which move into a drawer that slides in from the left on narrow screens.
export function NavigationBarLegacy({ drawer, stamp }: { drawer: DrawerControls; stamp: string | undefined }) {
  const assetUrl = useAssetUrl()
  const { open, toggle, close, badge, button, links, setPlace } = drawer
  return (
    <nav className={open ? 'navbar navbar-legacy menu-open' : 'navbar navbar-legacy'}>
      <button
        ref={button}
        type="button"
        className="menu-button"
        aria-label={badge ? `menu, ${badge.label}` : 'menu'}
        aria-expanded={open}
        aria-controls="nav-links"
        onClick={toggle}
      >
        <svg viewBox="0 0 24 24" width={24} height={24} aria-hidden="true">
          <path d={open ? 'M5 5l14 14M19 5L5 19' : 'M3 6h18M3 12h18M3 18h18'} stroke="currentColor" strokeWidth={2} />
        </svg>
        {badge && <span className="count-badge">{badge.count}</span>}
      </button>
      {/* The environment's stamp is at the logo's corner, outside the link, so that it doesn't change its name. */}
      <div className="navbar-logo">
        <NavLink to="/" end className="logo">
          <img src={assetUrl('p_3d_spin.gif')} alt="parking.radio" width={36} height={36} />
        </NavLink>
        {stamp && <span className="environment-stamp">{stamp}</span>}
      </div>
      <div ref={links} id="nav-links" className="nav-links">
        <div ref={setPlace} className="drawer-place" />
        {PAGES.map(({ to, name }) => (
          <NavLink key={to} to={to} end={to === '/'}>
            {name}
          </NavLink>
        ))}
        {/* Opens in a new tab without navigating, so it has to close the menu itself. */}
        <a href={MERCH_URL} target="_blank" rel="noreferrer" onClick={close}>
          merch
        </a>
      </div>
      {/* Dims the page while the menu is open, so tapping anywhere outside the menu closes it
          (including over iframes, which would swallow a document-level click listener's events). */}
      <div className="menu-backdrop" aria-hidden="true" onClick={close} />
    </nav>
  )
}
