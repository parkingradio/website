import { randomBytes } from 'node:crypto'
import { STAND_IN_VIDEOS } from './stand-in-videos.js'
import { PAGE_SIZE } from './youtube.js'
import type { ChannelVideo, Live, ScheduledLive, YouTube } from './youtube.js'

// What the server uses in place of YouTube with YOUTUBE_STAND_IN, e.g. in development and in tests, so that nothing
// reaches YouTube (see "YouTube" in the README). It takes any access token, and has no uploads until it has lives. Lives
// are simulated: they can be scheduled, started and ended (see `scheduleLive`, `startLive` and `endLive`), each with a
// video of its own, with a made-up id, or a real video's, so that the site can play it, which goes at the top of the
// uploads when it's scheduled, and again when it starts, as on YouTube. They're only kept in memory. The broadcasts created
// for sets are scheduled lives too, whatever their privacy, though in development they're unlisted: they'd otherwise never be
// on the radio there. The channel's videos are those of STAND_IN_VIDEOS, which aren't lives anymore, and the lives that have started. Only the videos of
// STAND_IN_VIDEOS, which are real, have thumbnails, so that pages only load sets' covers that YouTube has.

export type YouTubeStandIn = YouTube & {
  // Schedules a live, a day after the last one scheduled, or after now, and gives its video's id and title.
  scheduleLive(): StandInLive
  // Starts the soonest scheduled live, or else a new one, or the one with the video `videoId` when it's given, a new one if
  // it isn't scheduled, e.g. since the server restarted, ending the one under way, if any, and gives its video's id and title.
  startLive(videoId?: string): StandInLive
  // Ends the live under way, and says whether there was one.
  endLive(): boolean
}

// A live's video, as the endpoints that simulate lives give it (see stand-in-routes.ts).
export type StandInLive = { id: string; title: string }

const DAY_MS = 24 * 60 * 60 * 1000

// The videos of STAND_IN_VIDEOS, as `videos` gives them.
const KNOWN: readonly ChannelVideo[] = STAND_IN_VIDEOS.map(({ id, title, publishedAt, liveStartedAt }) => ({
  id,
  title,
  publishedAt: new Date(publishedAt),
  liveStartedAt: new Date(liveStartedAt),
}))

type Video = { id: string; title?: string; scheduledStart?: Date; startedAt?: Date; ended?: true }

export function youTubeStandIn(now = () => new Date()): YouTubeStandIn {
  const videos: Video[] = []
  let made = 0

  // A video of its own for a live, at the top of the uploads, unless it's given one: its id is 11 characters, as YouTube's
  // are, and random, since sets keep the ids of theirs once the server restarts.
  function newLive({ id, title }: { id?: string; title?: string } = {}): Video {
    made += 1
    const video = { id: id ?? randomBytes(8).toString('base64url'), title: title ?? `Stand-in live ${made}` }
    videos.unshift(video)
    return video
  }

  const isScheduled = (video: Video): video is Video & ScheduledLive => video.scheduledStart !== undefined && video.startedAt === undefined
  const isLive = (video: Video): video is Video & Live => video.startedAt !== undefined && !video.ended

  function endLive() {
    const live = videos.find(isLive)
    if (live) live.ended = true
    return live !== undefined
  }

  return {
    async uploads(_token, _uploadsPlaylistId, { pending = [] } = {}) {
      const read = videos.slice(0, PAGE_SIZE)
      return {
        lives: read.filter(isLive).map(({ id, title, startedAt }) => ({ id, title, startedAt })),
        scheduled: read.filter(isScheduled).map(({ id, title, scheduledStart }) => ({ id, title, scheduledStart })),
        started: pending.filter((id) => videos.some((video) => video.id === id && video.startedAt !== undefined)),
      }
    },

    async videos() {
      const lives: ChannelVideo[] = videos
        .filter((video) => video.startedAt !== undefined)
        .map(({ id, title, startedAt }) => ({ id, title: title!, publishedAt: startedAt!, liveStartedAt: startedAt! }))
      // A video that's there more than once, e.g. one of STAND_IN_VIDEOS that a live was started with, is only its
      // newest live.
      return [...lives, ...KNOWN].filter((video, index, all) => all.findIndex(({ id }) => id === video.id) === index)
    },

    async createBroadcast(_token, { title, start }) {
      const video = newLive({ title })
      video.scheduledStart = start
      return video.id
    },

    async deleteBroadcast(_token, id) {
      const index = videos.findIndex((video) => video.id === id)
      if (index === -1) return 'gone'
      if (!isScheduled(videos[index])) return 'started'
      videos.splice(index, 1)
      return 'deleted'
    },

    scheduleLive() {
      const last = Math.max(now().getTime(), ...videos.filter(isScheduled).map((video) => video.scheduledStart.getTime()))
      const video = newLive()
      video.scheduledStart = new Date(last + DAY_MS)
      return { id: video.id, title: video.title! }
    },

    startLive(videoId) {
      endLive()
      const scheduled = videos.filter(isScheduled).sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime())
      const video = (videoId === undefined ? scheduled[0] : scheduled.find(({ id }) => id === videoId)) ?? newLive({ id: videoId })
      video.startedAt = now()
      // At the top of the uploads, as YouTube puts it when it starts.
      videos.splice(videos.indexOf(video), 1)
      videos.unshift(video)
      return { id: video.id, title: video.title! }
    },

    endLive,

    async hasThumbnail(videoId) {
      return KNOWN.some(({ id }) => id === videoId)
    },
  }
}
