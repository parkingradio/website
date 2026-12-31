import { describe, expect, it, vi } from 'vitest'
import pino from 'pino'
import type { FastifyBaseLogger } from 'fastify'
import { CHECK_AGAIN_AFTER_MS, coverChecks } from './covers.js'
import type { CoversStore } from './covers.js'
import type { YouTube } from '../video/youtube.js'

// Checking whether YouTube has the thumbnails of sets' videos (see "Covers" in docs/design/server/sessions.md), with a
// store and a YouTube of their own. Which videos the store says are due is tested against the database, in
// covers.db.test.ts.

const NOW = Date.parse('2026-12-17T12:00:00Z')

function setUp(due: string[]) {
  const hasThumbnail = vi.fn<YouTube['hasThumbnail']>(async (videoId) => videoId !== 'missing0001')
  const saved: { videoId: string; found: boolean; at: Date }[] = []
  const store: CoversStore = {
    due: vi.fn(async () => due),
    save: vi.fn(async (videoId, found, at) => void saved.push({ videoId, found, at })),
  }
  const lines: string[] = []
  const log = pino({}, { write: (line: string) => lines.push(line) }) as unknown as FastifyBaseLogger
  const logged = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>)
  return { checks: coverChecks({ store, youtube: { hasThumbnail }, log, now: () => NOW }), store, hasThumbnail, saved, logged }
}

describe("checking the thumbnails of sets' videos", () => {
  it('checks the videos that are due, those without an answer or with one an hour old, and keeps the answers', async () => {
    const { checks, store, saved } = setUp(['present0001', 'missing0001'])
    await checks.check()

    expect(store.due).toHaveBeenCalledWith(new Date(NOW - CHECK_AGAIN_AFTER_MS))
    expect(saved.sort((a, b) => a.videoId.localeCompare(b.videoId))).toEqual([
      { videoId: 'missing0001', found: false, at: new Date(NOW) },
      { videoId: 'present0001', found: true, at: new Date(NOW) },
    ])
  })

  it('checks the videos it is given, e.g. those of a set being saved, sharing the check of a video under way', async () => {
    const { checks, store, hasThumbnail, saved } = setUp([])
    await Promise.all([checks.check(['present0001', 'present0002']), checks.check(['present0002'])])
    expect(store.due).not.toHaveBeenCalled()
    expect(hasThumbnail.mock.calls.map(([videoId]) => videoId)).toEqual(['present0001', 'present0002'])
    expect(saved.map(({ videoId }) => videoId)).toEqual(['present0001', 'present0002'])
  })

  it("goes on with the other videos when an answer can't be kept, and logs it", async () => {
    const { checks, store, saved, logged } = setUp(['present0001', 'present0002'])
    vi.mocked(store.save).mockRejectedValueOnce(new Error('The database is down'))
    await checks.check()
    expect(saved.map(({ videoId }) => videoId)).toEqual(['present0002'])
    expect(logged()).toEqual([expect.objectContaining({ level: 50, videoId: 'present0001', msg: "Failed to keep YouTube's answer about a video's thumbnail" })])
  })

  it("keeps a video's last answer when YouTube can't tell, and logs why as a warning, once for all the videos", async () => {
    const { checks, hasThumbnail, saved, logged } = setUp(['present0001', 'present0002', 'present0003'])
    hasThumbnail.mockRejectedValueOnce(new Error('YouTube responded to a thumbnail with 429'))
    hasThumbnail.mockRejectedValueOnce(new Error('YouTube cannot be reached for a thumbnail: fetch failed'))
    await checks.check()

    expect(saved.map(({ videoId }) => videoId)).toEqual(['present0003'])
    expect(logged()).toEqual([
      expect.objectContaining({ level: 40, failed: 2, first: 'present0001: YouTube responded to a thumbnail with 429' }),
    ])
  })

  it('responds once the time is up, while the checks go on and keep their answers once they end', async () => {
    const { checks, hasThumbnail, saved } = setUp(['present0001'])
    let answer!: (found: boolean) => void
    hasThumbnail.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))

    await checks.check(['present0001'], 10)
    expect(saved).toEqual([])

    answer(true)
    await vi.waitFor(() => expect(saved).toEqual([{ videoId: 'present0001', found: true, at: new Date(NOW) }]))
  })

  it('stops checking, and cuts short the checks under way, keeping nothing of them', async () => {
    const { checks, hasThumbnail, saved, logged } = setUp(['present0001'])
    hasThumbnail.mockImplementationOnce(
      (_, signal) => new Promise((_resolve, reject) => signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))),
    )
    checks.start()
    await vi.waitFor(() => expect(hasThumbnail).toHaveBeenCalled())

    checks.stop()
    await checks.stopped()
    expect(saved).toEqual([])
    expect(logged()).toEqual([])
  })
})
