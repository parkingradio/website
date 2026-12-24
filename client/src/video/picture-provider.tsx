import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { useLocation } from 'react-router'
import { usePlayer } from '../player/player-context'
import { isLive } from '../player/radio'
import { ArchiveVideoWindow } from './archive-video-window'
import { loadPosition } from './floating-position'
import { PictureContext } from './picture-context'
import type { Picture } from './picture-context'
import { PictureWindow } from './picture-window'
import { YouTubePicture } from './youtube-picture'

// While it's shown, YouTube's player docks into the home page's box as long as more than half of the box is on screen,
// and floats otherwise.
const ON_SCREEN_RATIO = 0.5

// What the navigation bar and the player's bar cover of the screen, at its top and at its bottom, in pixels (see
// --navbar-cover in layout.css and --player-height in player/player.css): what's under them isn't on screen.
function bars(): { top: number; bottom: number } {
  const style = getComputedStyle(document.documentElement)
  const height = (name: string) => parseFloat(style.getPropertyValue(name)) || 0
  return { top: height('--navbar-cover'), bottom: height('--player-height') }
}

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false

// How much of `box` is on screen, between the bars, as the IntersectionObserver below has it. A box that has no size,
// as where nothing is laid out, counts as on screen.
function onScreenRatio(box: HTMLElement): number {
  const rect = box.getBoundingClientRect()
  if (rect.height === 0) return 1
  const { top, bottom } = bars()
  const visible = Math.min(rect.bottom, window.innerHeight - bottom) - Math.max(rect.top, top)
  return Math.max(0, visible) / rect.height
}

// Lays `picture` over `box`, where it is in the page, so that it scrolls with it (see .picture.docked in picture.css).
function placeOver(picture: HTMLElement, box: HTMLElement) {
  const rect = box.getBoundingClientRect()
  picture.style.setProperty('--dock-top', `${rect.top + window.scrollY}px`)
  picture.style.setProperty('--dock-left', `${rect.left + window.scrollX}px`)
  picture.style.setProperty('--dock-width', `${rect.width}px`)
  picture.style.setProperty('--dock-height', `${rect.height}px`)
}

/**
 * The radio's picture, which every page shares (see "States" in docs/design/client/player.md): YouTube's
 * player, made once for the whole site, since an iframe that's moved elsewhere in the page loads again. It's laid over
 * the home page's box, which the page gives through `dock` (see RadioPicture): unseen while it isn't shown, so that it's
 * ready to play there, and while it's shown, as long as more than half of the box is on screen. Otherwise it floats while
 * it's shown, and during a live, it waits unseen where it floats, ready to play from any page. It's rendered after
 * `children`, the page, so that it's drawn over it, and before `bar`, the player's bar, which needs to know whether the
 * live is ready, so that it's drawn under it. During a live, it starts the live muted, docked, as the home page loads (see
 * `RadioPlayer.startMuted`).
 *
 * The videos of the sets from Archives play in a window of their own, which floats in the same place.
 */
export function PictureProvider({ children, bar }: { children: ReactNode; bar: ReactNode }) {
  const { attachPicture, current, startMuted, forgoMutedStart, pause } = usePlayer()
  const { key } = useLocation()
  const [loadedKey] = useState(key)
  const [picture] = useState(() => new YouTubePicture())
  const view = useSyncExternalStore(picture.subscribe, picture.getView)
  const frame = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<HTMLElement | null>(null)
  // Whether YouTube's player is made: once the home page's box has shown, or once there's a live, on any page.
  const [wanted, setWanted] = useState(false)
  // Where the picture floats, and the sets' videos.
  const [position, setPosition] = useState(loadPosition)
  const live = isLive(current)
  if (live && !wanted) setWanted(true)
  const [onScreen, setOnScreen] = useState(true)

  useEffect(() => picture.connect(frame.current!, attachPicture(picture)), [picture, attachPicture])

  // The box is measured as soon as it's there, so that the picture doesn't float for a moment on arriving at the home
  // page, once the page opens at its top (see ScrollToTop in layout.tsx), then followed as it scrolls and changes size.
  const dock = useCallback((box: HTMLElement | null) => {
    setBox(box)
    if (!box) return
    setWanted(true)
    setOnScreen(onScreenRatio(box) > ON_SCREEN_RATIO)
  }, [])

  // From the time it's wanted, YouTube's player has the video of the set or the live the page shows ready, so that a
  // click on the cover, or during a live on the player's bar, can start it at once.
  useEffect(() => {
    if (wanted) picture.cue(current)
  }, [wanted, current, picture])

  // The live starts muted as the home page loads, once it can start docked, for visitors who didn't ask for less motion,
  // unless they've navigated since (see "Stopped or paused" in docs/design/client/player.md).
  useEffect(() => {
    if (key !== loadedKey) forgoMutedStart()
    else if (box && onScreen && view.readyVideo && !reducedMotion()) startMuted()
  }, [key, loadedKey, box, onScreen, view.readyVideo, startMuted, forgoMutedStart])

  // Laid over the box before the page is drawn.
  useLayoutEffect(() => {
    if (!box) return
    const place = () => placeOver(container.current!, box)
    place()
    // What's on screen is what the bars leave of it, which changes with the screen's size, e.g. on short screens, where
    // the navigation bar scrolls away (see --navbar-cover in layout.css): the observer is made again then.
    let intersection: IntersectionObserver | null = null
    let covered = ''
    const observe = () => {
      const { top, bottom } = bars()
      const rootMargin = `-${top}px 0px -${bottom}px 0px`
      if (typeof IntersectionObserver === 'undefined' || rootMargin === covered) return
      covered = rootMargin
      intersection?.disconnect()
      intersection = new IntersectionObserver((entries) => setOnScreen(entries.at(-1)!.intersectionRatio > ON_SCREEN_RATIO), {
        rootMargin,
        threshold: [ON_SCREEN_RATIO, ON_SCREEN_RATIO + 0.05],
      })
      intersection.observe(box)
    }
    observe()
    window.addEventListener('resize', observe)
    // The box moves in the page when what's above it changes size, e.g. what the home page reads, once it's read, or
    // goes away, which the page's content follows.
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    resize?.observe(box)
    resize?.observe(box.closest('.page')?.firstElementChild ?? document.body)
    return () => {
      window.removeEventListener('resize', observe)
      intersection?.disconnect()
      resize?.disconnect()
    }
  }, [box])

  const docked = view.player && box !== null && onScreen
  // While it isn't shown, YouTube's player waits over the box, or during a live without it, where it floats.
  const place = view.player ? (docked ? 'docked' : 'floating') : box !== null ? 'docked' : live ? 'floating' : null
  const value = useMemo<Picture>(() => ({ view, docked, dock }), [view, docked, dock])

  return (
    <PictureContext value={value}>
      {children}
      <PictureWindow
        container={container}
        frame={frame}
        shown={view.player}
        place={place}
        label="image de la radio"
        closeLabel="arrêter la radio"
        onClose={pause}
        position={position}
        onPosition={setPosition}
      />
      <ArchiveVideoWindow position={position} onPosition={setPosition} />
      {bar}
    </PictureContext>
  )
}
