import { useMemo } from 'react'

const BAR_WIDTH = 2
const BAR_STEP = 4
const HEIGHT = 26
// The shape loops every BARS bars: the strip is at least as wide as the waveform's box ever gets (see `maxWidth`
// below).
const BARS = 512
const STRIP_WIDTH = BARS * BAR_STEP
// How fast it scrolls while the radio plays, in bars per second.
const BARS_PER_SECOND = 14

// A number from 0 to 1 that looks random but is always the same for the same `n`.
function noise(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

// A wave that goes through `periods` whole periods over the strip, so that the shape joins up where it loops.
function wave(i: number, periods: number, phase: number): number {
  return Math.sin((2 * Math.PI * periods * i) / BARS + phase)
}

// The height of bar `i` of the strip, from 0.12 to 1, for a set whose shape is `seed`: smooth waves, with a little
// noise.
function barHeight(i: number, seed: number): number {
  const smooth = 0.55 * wave(i, 15, seed) + 0.3 * wave(i, 4, seed * 1.7) + 0.15 * wave(i, 73, seed * 3.1)
  return Math.min(1, Math.max(0.12, 0.5 + 0.35 * smooth + 0.35 * (noise(i + seed * 1000) - 0.5)))
}

// A track's shape, from its id.
function seedOf(id: string): number {
  let seed = 0
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) % 1000
  return seed + 1
}

// The bars of a set's strip, twice in a row, as an SVG path, in whole pixels, so that they're crisp while still.
function stripPath(seed: number): string {
  let path = ''
  for (let i = 0; i < 2 * BARS; i++) {
    const height = Math.round(barHeight(i % BARS, seed) * HEIGHT)
    path += `M${i * BAR_STEP} ${Math.round((HEIGHT - height) / 2)}h${BAR_WIDTH}v${height}h-${BAR_WIDTH}z`
  }
  return path
}

/**
 * A waveform that isn't drawn from the sound (the audio is on SoundCloud's CDN, out of reach of the page): a shape of
 * its own for each track, which scrolls to the left while `moving`, and stands still, dimmed, otherwise. It doesn't
 * scroll for visitors who asked their system for less motion.
 *
 * It's drawn once, and scrolled by a CSS animation of its transform (see player.css), which browsers run off the page's
 * main thread: in Safari, the embedded YouTube player shares that thread, and a waveform drawn on every frame stutters.
 */
export function Waveform({ trackId, moving }: { trackId: string; moving: boolean }) {
  const path = useMemo(() => stripPath(seedOf(trackId)), [trackId])
  return (
    <div className={moving ? 'player-wave moving' : 'player-wave'} style={{ maxWidth: STRIP_WIDTH }} aria-hidden="true">
      <svg width={2 * STRIP_WIDTH} height={HEIGHT} style={{ animationDuration: `${BARS / BARS_PER_SECOND}s` }}>
        <path d={path} />
      </svg>
    </div>
  )
}
