import { fireEvent, render, screen, within } from '@testing-library/react'
import { createElement } from 'react'
import { MemoryRouter } from 'react-router'
import type { Schema } from '../api/client'
import App from '../app'
import { ON_AIR_SET, requestsTo, withStatus } from '../test-utils'

// What the tests of the player playing a set from Archives share, with and without its video: what the server answers, and
// the site and its bar.

// The radio's set on air, which started a minute ago, and the live.
const AURORE: Schema<'PublicSet'> = {
  ...ON_AIR_SET,
  id: 'aurore',
  youtubeVideo: { id: 'aurore-vid1', url: 'https://www.youtube.com/watch?v=aurore-vid1' },
}
export const LIVE: Schema<'LiveVideo'> = { id: 'liveVideo01', title: 'NUIT EN DIRECT', startedAt: '2026-12-01T02:04:00.000Z' }

const IN_AN_HOUR = () => new Date(Date.now() + 60 * 60 * 1000).toISOString()
export const airing = (live: Schema<'LiveVideo'> | null = null) => ({
  ok: true,
  live,
  current: { set: AURORE, startedAt: new Date(Date.now() - 60 * 1000).toISOString(), durationMs: 60 * 60 * 1000 },
  upcoming: [],
})
export const stream = (id: string, expiresAt = IN_AN_HOUR()) => ({ ok: true, url: `https://cdn.test/${id}.m3u8`, format: 'aac', expiresAt })
export const NOT_PLAYABLE = () => withStatus(404, { ok: false, error: 'Not a public set that can be played' })
export const UNAVAILABLE = () => withStatus(503, { ok: false, error: 'This set cannot be played right now' })
export const streamAsks = (id: string) => requestsTo('GET', `/api/sets/${id}/stream`).length

export function renderSite(path = '/archives') {
  return render(createElement(MemoryRouter, { initialEntries: [path] }, createElement(App)))
}

export const bar = () => screen.getByRole('region', { name: 'lecteur' })
export const inBar = () => within(bar())
export const playButton = () => inBar().getAllByRole('button')[0]
export const radioButton = () => bar().querySelector<HTMLButtonElement>('.player-radio')!
export const failure = () => inBar().getByRole('status')
export const slider = () => inBar().getByRole('slider', { name: 'position' })

// Moves the bar's progress bar to `seconds`, and lets go of it.
export function slideTo(seconds: number) {
  fireEvent.input(slider(), { target: { value: String(seconds) } })
  fireEvent.change(slider(), { target: { value: String(seconds) } })
}
