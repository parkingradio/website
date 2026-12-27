import { NavLink } from 'react-router'
import { useAssetUrl } from './config-context'
import type { DrawerControls } from './drawer-context'
import { MERCH_URL, PAGES } from './navigation-links'
import './navigation-bar.css'

// The bar's pages, in order: À propos too, which the legacy bar has no room for.
const BAR_PAGES = [...PAGES, { to: '/a-propos', name: 'à propos' }]

// The links' numbers in the full-screen menu, e.g. "01", which screen readers skip.
const number = (index: number) => String(index + 1).padStart(2, '0')

// The navigation bar while the `nouveau-menu` flag is on (see "Navigation bar" in docs/design/client/architecture.md): a
// single row, the spinning P on the left and the links in the middle, and on narrow screens, « parking.radio » and a
// « menu » button, which opens the links full screen. The button comes before the links, so that the keyboard goes from
// it into the menu, since what the menu covers can't be reached while it's open (see Layout).
export function NavigationBar({ drawer, stamp }: { drawer: DrawerControls; stamp: string | undefined }) {
  const assetUrl = useAssetUrl()
  const { open, toggle, close, badge, button, links, setPlace } = drawer
  return (
    <nav className={open ? 'navbar navbar-new menu-open' : 'navbar navbar-new'}>
      {/* The P, or on narrow screens « parking.radio », and the environment's stamp next to it, outside the link, so that
          it doesn't change its name. */}
      <div className="navbar-logo">
        <NavLink to="/" end className="logo" aria-label="parking.radio">
          <img src={assetUrl('p_3d_spin.gif')} alt="" width={36} height={36} />
          <span className="logo-name">parking.radio</span>
        </NavLink>
        {stamp && <span className="environment-stamp">{stamp}</span>}
      </div>
      <button
        ref={button}
        type="button"
        className="menu-button"
        aria-label={badge ? `menu, ${badge.label}` : undefined}
        aria-expanded={open}
        aria-controls="nav-links"
        onClick={toggle}
      >
        {open ? 'fermer' : 'menu'}
        {badge && <span className="count-badge">{badge.count}</span>}
      </button>
      <div ref={links} id="nav-links" className="nav-links">
        <div ref={setPlace} className="drawer-place" />
        <div className="nav-pages">
          {BAR_PAGES.map(({ to, name }, index) => (
            <NavLink key={to} to={to} end={to === '/'} className="nav-page">
              <span className="nav-number" aria-hidden="true">
                {number(index)}
              </span>
              <span className={to === '/' ? 'nav-name nav-site' : 'nav-name'}>{name}</span>
            </NavLink>
          ))}
          {/* Opens in a new tab without navigating, so it has to close the menu itself, giving the focus to its button,
              rather than leaving it on a link that's no longer shown. */}
          <a
            href={MERCH_URL}
            target="_blank"
            rel="noreferrer"
            className="nav-page"
            onClick={() => {
              if (!open) return
              close()
              button.current?.focus()
            }}
          >
            <span className="nav-number" aria-hidden="true">
              {number(BAR_PAGES.length)}
            </span>
            {/* With U+FE0E, so that iPhones don't draw the arrow as a colored emoji, since this font doesn't have it. The
                site's other arrows don't need it: they're in monospace text, where iPhones take them from a font that has
                them, and U+FE0E would make them smaller. */}
            <span className="nav-name">
              merch<span className="nav-arrow" aria-hidden="true">{'\u2197\ufe0e'}</span>
            </span>
          </a>
        </div>
      </div>
    </nav>
  )
}
