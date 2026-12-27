import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter, useNavigate } from 'react-router'
import App from './app'
import { DRAWER_SCREENS } from './drawer-context'
import { configBody, held, mockFetch, stubMatchMedia } from './test-utils'

// Renders the site at `path`, and returns the navigation bar's menu button, once the bar shows, which is once the
// configuration says which one to show.
async function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
      <Back />
    </MemoryRouter>,
  )
  return await screen.findByRole('button', { name: 'menu' })
}

function Back() {
  const navigate = useNavigate()
  return <button onClick={() => navigate(-1)}>back</button>
}

// The configuration, with the `nouveau-menu` flag on or off (see "Navigation bar" in docs/design/client/architecture.md).
const configOf = (nouveauMenu: boolean, fields = {}) => configBody({ 'nouveau-menu': nouveauMenu }, fields)

// The navigation bar, rather than the admin menu, which can be in it.
const bar = () => screen.getAllByRole('navigation')[0]
// The bar's links and buttons are in lowercase: only a stamp is in capitals.
const stamp = () => within(bar()).queryByText(/^[A-Z]+$/)

const BARS = [
  { bar: 'the legacy bar', nouveauMenu: false },
  { bar: 'the new bar', nouveauMenu: true },
]

// The menu only shows on narrow screens, which jsdom doesn't lay out, so these tests check the menu
// button's aria-expanded, which is set from the same state as the menu's visibility.
describe.each(BARS)('Layout menu, with $bar', ({ nouveauMenu }) => {
  beforeEach(() => mockFetch({ '/api/config': configOf(nouveauMenu) }))

  it('starts closed and toggles when the menu button is clicked', async () => {
    const button = await renderAt('/')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveAttribute('aria-controls', 'nav-links')

    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes after navigating to another page, and stays closed when going back', async () => {
    const button = await renderAt('/')
    fireEvent.click(button)

    const archives = screen.getByRole('link', { name: 'archives' })
    fireEvent.click(archives)
    expect(archives).toHaveClass('active')
    expect(button).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(archives).not.toHaveClass('active')
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes when a link to the current page is clicked', async () => {
    const button = await renderAt('/archives')
    fireEvent.click(button)

    fireEvent.click(screen.getByRole('link', { name: 'archives' }))
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('opens at its top, wherever it was left scrolled to', async () => {
    const button = await renderAt('/')
    const links = document.getElementById(button.getAttribute('aria-controls')!)!
    fireEvent.click(button)
    links.scrollTop = 50
    fireEvent.click(button)
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    expect(links.scrollTop).toBe(0)
  })

  it('closes on Escape and gives focus back to the menu button', async () => {
    const button = await renderAt('/')
    // From inside the menu, or from the page, where WebKit leaves the focus when the button is clicked.
    for (const focused of [screen.getByRole('link', { name: 'programmation' }), document.body]) {
      fireEvent.click(button)
      focused.focus()
      fireEvent.keyDown(focused, { key: 'Escape' })
      expect(button).toHaveAttribute('aria-expanded', 'false')
      expect(button).toHaveFocus()
      button.blur()
    }
  })

  it('stays open when Escape was for something else, and leaves the focus alone once closed', async () => {
    const button = await renderAt('/')
    fireEvent.click(button)
    const forThePage = (event: Event) => event.preventDefault()
    document.body.addEventListener('keydown', forThePage)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    document.body.removeEventListener('keydown', forThePage)
    expect(button).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(button)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(button).not.toHaveFocus()
  })

  it('closes once the window is widened past the narrow screens, and not otherwise', async () => {
    const screens = stubMatchMedia((query) => query === DRAWER_SCREENS)
    const button = await renderAt('/')
    fireEvent.click(button)
    screens.change(() => true)
    expect(button).toHaveAttribute('aria-expanded', 'true')

    screens.change(() => false)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    // Still opens on a wide screen, e.g. where the screen can't be told.
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('Layout menu, with the legacy bar', () => {
  beforeEach(() => mockFetch({ '/api/config': configOf(false) }))

  it('closes when tapping outside the menu', async () => {
    const button = await renderAt('/')
    fireEvent.click(button)

    // jsdom doesn't hit-test, so click the backdrop covering the page directly.
    fireEvent.click(document.querySelector('.menu-backdrop')!)
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('leaves the page under it as it is while it is open', async () => {
    const button = await renderAt('/')
    fireEvent.click(button)
    expect(screen.getByRole('main').closest('[inert]')).toBeNull()
  })
})

describe('Layout menu, with the new bar', () => {
  beforeEach(() => mockFetch({ '/api/config': configOf(true) }))

  it('reads « fermer » while it is open, which screen readers read too', async () => {
    const button = await renderAt('/')
    expect(button).toHaveTextContent(/^menu$/)
    fireEvent.click(button)
    expect(button).toHaveAccessibleName('fermer')
    expect(button).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(button)
    expect(button).toHaveAccessibleName('menu')
  })

  it('numbers its links, without screen readers reading the numbers, and points « merch » to the store', async () => {
    const button = await renderAt('/')
    const menu = within(document.getElementById(button.getAttribute('aria-controls')!)!)
    const links = menu.getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual([
      '01parking.radio',
      '02programmation',
      '03archives',
      '04synth meetups',
      '05appliquer',
      '06contribuer',
      '07à propos',
      '08merch↗\ufe0e',
    ])
    const names = ['parking.radio', 'programmation', 'archives', 'synth meetups', 'appliquer', 'contribuer', 'à propos', 'merch']
    links.forEach((link, index) => expect(link).toHaveAccessibleName(names[index]))
    const merch = links.at(-1)!
    expect(merch).toHaveAttribute('href', 'https://parkingdotradio.bigcartel.com/products')
    expect(merch).toHaveAttribute('target', '_blank')
    expect(screen.getByRole('link', { name: 'archives' })).toHaveAttribute('href', '/archives')
  })

  it('leads to the main page from « parking.radio », the P or its name', async () => {
    await renderAt('/archives')
    const [logo, link] = within(bar()).getAllByRole('link', { name: 'parking.radio' })
    expect(logo).toHaveAttribute('href', '/')
    expect(logo.querySelector('img')).toHaveAttribute('src', 'https://assets.example.test/p_3d_spin.gif')
    expect(link).toHaveAttribute('href', '/')
  })

  it('keeps the keyboard and screen readers off what it covers while it is open', async () => {
    const button = await renderAt('/')
    const covered = () => screen.getByRole('main').closest('[inert]')
    expect(covered()).toBeNull()
    fireEvent.click(button)
    // The page, its footer and the player's bar.
    expect(covered()).toContainElement(screen.getByRole('contentinfo'))
    expect(covered()).toContainElement(screen.getByRole('region', { name: 'lecteur' }))
    expect(covered()).not.toContainElement(button)
    fireEvent.click(button)
    expect(covered()).toBeNull()
  })

  it('closes when « merch » is followed, giving the focus to its button, since the store opens in a new tab', async () => {
    const button = await renderAt('/')
    fireEvent.click(button)
    const merch = screen.getByRole('link', { name: 'merch' })
    // Without leaving the page, which jsdom would try to.
    merch.addEventListener('click', (event) => event.preventDefault())
    fireEvent.click(merch)
    expect(button).toHaveAttribute('aria-expanded', 'false')
    expect(button).toHaveFocus()
  })
})

describe('Layout navigation bar', () => {
  it('is empty until the app knows which one to show', async () => {
    const config = held()
    mockFetch({ '/api/config': config.body })
    render(
      <MemoryRouter initialEntries={['/']}>
        <App />
      </MemoryRouter>,
    )
    // Not even a landmark, for screen readers.
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(document.querySelector('.navbar')).toBeEmptyDOMElement()

    await config.answer(configOf(true))
    expect(within(bar()).getByRole('button', { name: 'menu' })).toHaveTextContent('menu')
  })

  it("is the legacy bar when the configuration can't be fetched", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch({ '/api/config': { ok: false, error: 'Boom' } })
    const button = await renderAt('/')
    // The legacy bar's button is an icon, and its drawer has a backdrop.
    expect(button.querySelector('svg')).toBeInTheDocument()
    expect(document.querySelector('.navbar-legacy .menu-backdrop')).toBeInTheDocument()
  })

  it("doesn't make the page again when it shows", async () => {
    const config = held()
    mockFetch({ '/api/config': config.body })
    render(
      <MemoryRouter initialEntries={['/archives']}>
        <App />
      </MemoryRouter>,
    )
    const main = screen.getByRole('main')
    await act(() => config.answer(configOf(true)))
    expect(screen.getByRole('main')).toBe(main)
  })
})

describe.each(BARS)('Layout scrolling, with $bar', ({ nouveauMenu }) => {
  beforeEach(() => mockFetch({ '/api/config': configOf(nouveauMenu) }))

  it('opens another page at its top, but not the page that is already shown', async () => {
    await renderAt('/')

    fireEvent.click(screen.getByRole('link', { name: 'archives' }))
    expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith(0, 0)

    vi.mocked(window.scrollTo).mockClear()
    fireEvent.click(screen.getByRole('link', { name: 'archives' }))
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  it('leaves the page where the browser puts it when going back', async () => {
    render(
      <MemoryRouter initialEntries={['/', '/archives']} initialIndex={1}>
        <App />
        <Back />
      </MemoryRouter>,
    )
    const archives = await screen.findByRole('link', { name: 'archives' })

    fireEvent.click(screen.getByRole('button', { name: 'back' }))
    expect(archives).not.toHaveClass('active')
    expect(window.scrollTo).not.toHaveBeenCalled()
  })
})

describe.each(BARS)('Layout environment, with $bar', ({ nouveauMenu }) => {
  // So that each test sees the title the layout gives, rather than the one a previous test left.
  beforeEach(() => {
    document.title = ''
  })

  it('stamps the navigation bar and the title outside production', async () => {
    mockFetch({ '/api/config': configOf(nouveauMenu, { environment: 'test' }) })
    await renderAt('/')

    const navigationBar = within(bar())
    expect(await navigationBar.findByText('TEST')).toBeInTheDocument()
    // The title is set by an effect, which React can run after the stamp shows.
    await waitFor(() => expect(document.title).toBe('[TEST] parking.radio'))
    // The logo's link keeps its name.
    expect(navigationBar.getAllByRole('link', { name: 'parking.radio' })).toHaveLength(2)
  })

  it('says nothing in production', async () => {
    // CONFIG is production's.
    mockFetch({ '/api/config': configOf(nouveauMenu) })
    await renderAt('/')

    expect(stamp()).toBeNull()
    expect(document.title).toBe('parking.radio')
  })
})

describe('Layout environment', () => {
  it("says nothing when the configuration can't be fetched", async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockFetch({ '/api/config': { ok: false, error: 'Boom' } })
    await renderAt('/')

    await waitFor(() => expect(error).toHaveBeenCalled())
    expect(stamp()).toBeNull()
    expect(document.title).toBe('parking.radio')
  })
})

describe('Layout footer', () => {
  it('links every page to the privacy policy, which it marks as current there', () => {
    render(
      <MemoryRouter initialEntries={['/archives']}>
        <App />
      </MemoryRouter>,
    )

    const link = within(screen.getByRole('contentinfo')).getByRole('link', { name: 'confidentialité' })
    expect(link).not.toHaveAttribute('aria-current')
    fireEvent.click(link)
    expect(screen.getByRole('heading', { level: 1, name: 'Politique de confidentialité' })).toBeInTheDocument()
    expect(link).toHaveAttribute('aria-current', 'page')
  })
})
