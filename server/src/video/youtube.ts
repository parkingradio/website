import { z } from 'zod'
import { errorMessage, whyUnreachable } from '../api/errors.js'
import { YOUTUBE_VIDEO_ID, thumbnailUrl } from '../sessions/links.js'

// A minimal client for the YouTube Data API (https://developers.google.com/youtube/v3/docs), which reads a channel with an
// API key (see docs/design/server/video.md). Each request costs a unit of the key's daily quota. And whether YouTube has a
// video's thumbnail, which it's asked without the API (see `hasThumbnail`).
//
// The key is sent in a header, which Google's APIs take in place of the `key` parameter, so that it's never in a URL,
// which errors and logs could include. YouTube's messages don't include it either, but it's taken out of every message
// anyway, and its format is checked before it's sent (see `API_KEY`).
//
// YouTube's answers are checked against these schemas rather than trusted, and anything unexpected fails the request with
// an error that says what was wrong.
export const API = 'https://www.googleapis.com/youtube/v3'
const REQUEST_TIMEOUT_MS = 10_000

// The characters Google's API keys are made of, and the only ones a key is sent with: Node's fetch refuses a header
// with a line break in it, with an error that quotes the header, key included, and fails on characters past U+00FF too.
// It matches a blank key, so that the routes only say it's too short, but `get` refuses that too.
export const API_KEY = /^[A-Za-z0-9_-]*$/
export const NOT_AN_API_KEY = 'Not a YouTube API key, which only has letters, digits, - or _'

// A channel's handle, e.g. "@parkingdotradio", which can be in any script, as its `customUrl` gives it. One that doesn't
// start with "@" is an older custom address of the channel's, rather than a handle.
const HANDLE = /^@[^\s/?#]+$/

// A channel's handle, from its `customUrl`, or null when it has none.
export function handleOf(customUrl: string | undefined): string | null {
  return customUrl && HANDLE.test(customUrl) ? customUrl : null
}

const Channels = z.object({
  // Without any, when there's no such channel. There can only be one, since the request names one.
  items: z
    .array(
      z.object({
        // Without it when the channel has no custom URL, since only that's asked for.
        snippet: z.object({ customUrl: z.string().optional() }).optional(),
        contentDetails: z.object({ relatedPlaylists: z.object({ uploads: z.string().min(1) }) }),
      }),
    )
    .max(1)
    .optional(),
})

// How many of the newest uploads are read, for the lives (see "Reading YouTube" in
// docs/design/server/video.md). Up to 50 cost a single unit, for each of the two requests.
export const UPLOADS_READ = 20

const VideoId = z.string().regex(YOUTUBE_VIDEO_ID, 'not a video id')

// A page of a playlist's videos, with the token of the next page, if there's one.
const PlaylistPage = z.object({
  items: z.array(z.object({ contentDetails: z.object({ videoId: VideoId }) })).optional(),
  nextPageToken: z.string().min(1).optional(),
})

// The fields of the videos that are read, which are all YouTube answers with.
const VIDEO_FIELDS = 'items(id,snippet(title,liveBroadcastContent),liveStreamingDetails(scheduledStartTime,actualStartTime,actualEndTime))'

// Without the videos YouTube doesn't show anymore, e.g. one deleted since the uploads were read.
const Videos = z.object({
  items: z
    .array(
      z.object({
        id: VideoId,
        snippet: z.object({ title: z.string(), liveBroadcastContent: z.string() }),
        liveStreamingDetails: z
          .object({
            scheduledStartTime: z.iso.datetime({ offset: true }).optional(),
            actualStartTime: z.iso.datetime({ offset: true }).optional(),
            actualEndTime: z.iso.datetime({ offset: true }).optional(),
          })
          .optional(),
      }),
    )
    .optional(),
})

// How many videos a page of a playlist, or a request for videos, has at most, as YouTube allows: either costs a unit. And
// how many pages are read at most, so that a list that never ends fails rather than being read forever.
const PAGE_SIZE = 50
const MAX_PAGES = 100

// What `videos` reads of each video, which is all YouTube answers with.
const CHANNEL_VIDEO_FIELDS = 'items(id,snippet(title,publishedAt,liveBroadcastContent),status(privacyStatus),liveStreamingDetails(actualStartTime))'

const ChannelVideos = z.object({
  items: z
    .array(
      z.object({
        id: VideoId,
        snippet: z.object({ title: z.string(), publishedAt: z.iso.datetime({ offset: true }), liveBroadcastContent: z.string() }),
        status: z.object({ privacyStatus: z.string() }),
        liveStreamingDetails: z.object({ actualStartTime: z.iso.datetime({ offset: true }).optional() }).optional(),
      }),
    )
    .optional(),
})

// What Google's APIs answer when they fail: https://cloud.google.com/apis/design/errors.
const ErrorAnswer = z.object({
  error: z.object({ message: z.string().optional(), errors: z.array(z.object({ reason: z.string().optional() })).optional() }),
})

// The reasons YouTube gives for refusing requests for now, rather than refusing the key.
export const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded'])

// The key was refused: by YouTube, e.g. because it isn't valid, or the YouTube Data API isn't enabled for its project, or
// before asking YouTube, because it isn't in the format of Google's API keys (see `API_KEY`).
export class YouTubeKeyRefused extends Error {}

// YouTube answered with an error status, giving `reason` for it, if any, e.g. "playlistNotFound".
class YouTubeStatusError extends Error {
  constructor(
    message: string,
    readonly reason: string | undefined,
  ) {
    super(message)
  }
}

// A video that's live: it has started, and hasn't ended, as YouTube says.
export type Live = { id: string; title: string; startedAt: Date }

// A live that's scheduled, and hasn't started: when it's scheduled to start, as it was entered on YouTube.
export type ScheduledLive = { id: string; title: string; scheduledStart: Date }

// What's read of a channel's newest uploads: those that are live, and those that are scheduled.
export type Uploads = { lives: Live[]; scheduled: ScheduledLive[] }

// A public video of a channel's, as `videos` reads it: when it was published, and when its live started, for a video that
// was a live, or is one.
export type ChannelVideo = { id: string; title: string; publishedAt: Date; liveStartedAt: Date | null }

// What's read of a channel when its credentials are checked.
export type Channel = { uploadsPlaylistId: string; handle: string | null }

export type YouTube = {
  // The channel's uploads playlist and handle, or null when YouTube finds no such channel. Throws a YouTubeKeyRefused when
  // the key isn't in its format or YouTube refuses it, or another error, e.g. when YouTube can't be reached, or refuses
  // requests for now.
  channel(apiKey: string, channelId: string): Promise<Channel | null>
  // The UPLOADS_READ newest videos of an uploads playlist. Throws like `channel`, and when a video's id isn't one. `signal`
  // cuts the requests short, besides their timeout.
  uploads(apiKey: string, uploadsPlaylistId: string, signal?: AbortSignal): Promise<Uploads>
  // Every public video of an uploads playlist, but the lives that are only scheduled, page after page. Throws like
  // `uploads`, and when there are more pages than there should be.
  videos(apiKey: string, uploadsPlaylistId: string): Promise<ChannelVideo[]>
  // Whether YouTube has the 1280 × 720 size of the video's thumbnail, at the address of a set's cover (see "Covers" in
  // docs/design/server/sessions.md). Throws when YouTube can't tell, e.g. when it can't be reached, or answers otherwise.
  // `signal` cuts the request short, besides its timeout.
  hasThumbnail(videoId: string, signal?: AbortSignal): Promise<boolean>
}

// The ids of a page of the videos of an uploads playlist, the newest first, up to `maxResults`, and, when it's `paged`, the
// token of the next page, if there's one, which `pageToken` then asks for. Null when YouTube finds no such playlist, which
// is what it answers for the uploads of a channel that has none.
async function uploadsPage(
  apiKey: string,
  playlistId: string,
  { maxResults, paged = false, pageToken, signal }: { maxResults: number; paged?: boolean; pageToken?: string; signal?: AbortSignal },
): Promise<{ ids: string[]; nextPageToken?: string } | null> {
  // Only what's read of the answers (https://developers.google.com/youtube/v3/getting-started#partial), which costs no
  // more, rather than every video's description, thumbnails and so on.
  const fields = paged ? 'nextPageToken,items/contentDetails/videoId' : 'items/contentDetails/videoId'
  const query = { part: 'contentDetails', playlistId, maxResults: String(maxResults), fields, ...(pageToken && { pageToken }) }
  try {
    const { items, nextPageToken } = await get(apiKey, 'playlistItems', query, PlaylistPage, signal)
    return { ids: (items ?? []).map((item) => item.contentDetails.videoId), nextPageToken }
  } catch (error) {
    if (error instanceof YouTubeStatusError && error.reason === 'playlistNotFound') return null
    throw error
  }
}

async function get<T>(apiKey: string, resource: string, query: Record<string, string>, schema: z.ZodType<T>, signal?: AbortSignal): Promise<T> {
  if (!apiKey || !API_KEY.test(apiKey)) throw new YouTubeKeyRefused(NOT_AN_API_KEY)
  const redact = (message: string) => message.replaceAll(apiKey, '[key]')
  // Fetch's error isn't kept as the cause of this one, since the logs would include it, unredacted.
  const unreachable = (error: unknown) => new Error(`YouTube cannot be reached: ${redact(whyUnreachable(error))}`)
  let response: Response
  try {
    response = await fetch(`${API}/${resource}?${new URLSearchParams(query)}`, {
      headers: { 'X-Goog-Api-Key': apiKey, Accept: 'application/json' },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) : AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    throw unreachable(error)
  }
  if (!response.ok) {
    const answer = ErrorAnswer.safeParse(await response.json().catch(() => null))
    const reason = answer.data?.error.errors?.[0]?.reason
    const message = redact(answer.data?.error.message ?? '').slice(0, 500) || `${response.status}`
    if (reason && QUOTA_REASONS.has(reason)) throw new YouTubeStatusError(`YouTube refuses requests for now: ${message}`, reason)
    // What Google's APIs answer for a key that isn't valid, or can't be used for YouTube.
    if (response.status === 400 || response.status === 403) throw new YouTubeKeyRefused(`YouTube refused this key: ${message}`)
    throw new YouTubeStatusError(`YouTube responded to /${resource} with ${response.status}: ${message}`, reason)
  }
  const unexpected = (problem: string) => new Error(`Unexpected answer from YouTube to /${resource}: ${redact(problem)}`)
  let answer: unknown
  try {
    answer = await response.json()
  } catch (error) {
    // E.g. it isn't JSON, or the time to answer ran out while it was being read.
    throw unexpected(errorMessage(error))
  }
  const parsed = schema.safeParse(answer)
  if (!parsed.success) throw unexpected(z.prettifyError(parsed.error))
  return parsed.data
}

export const youtube: YouTube = {
  async channel(apiKey, channelId) {
    // Both parts in a single request, which costs a single unit.
    const query = { part: 'snippet,contentDetails', id: channelId, fields: 'items(snippet/customUrl,contentDetails/relatedPlaylists/uploads)' }
    const { items } = await get(apiKey, 'channels', query, Channels)
    const channel = items?.[0]
    if (!channel) return null
    return { uploadsPlaylistId: channel.contentDetails.relatedPlaylists.uploads, handle: handleOf(channel.snippet?.customUrl) }
  },

  async uploads(apiKey, uploadsPlaylistId, signal) {
    const ids = (await uploadsPage(apiKey, uploadsPlaylistId, { maxResults: UPLOADS_READ, signal }))?.ids ?? []
    if (ids.length === 0) return { lives: [], scheduled: [] }

    const query = { part: 'snippet,liveStreamingDetails', id: ids.join(','), fields: VIDEO_FIELDS }
    const { items } = await get(apiKey, 'videos', query, Videos, signal)
    const lives: Live[] = []
    const scheduled: ScheduledLive[] = []
    for (const { id, snippet, liveStreamingDetails: details } of items ?? []) {
      // `liveBroadcastContent` is "upcoming" for a live that's only scheduled, and "none" for any other video, a live that
      // has ended included.
      if (snippet.liveBroadcastContent === 'live' && details?.actualStartTime && !details.actualEndTime) {
        lives.push({ id, title: snippet.title, startedAt: new Date(details.actualStartTime) })
      } else if (snippet.liveBroadcastContent === 'upcoming' && details?.scheduledStartTime) {
        scheduled.push({ id, title: snippet.title, scheduledStart: new Date(details.scheduledStartTime) })
      }
    }
    return { lives, scheduled }
  },

  async videos(apiKey, uploadsPlaylistId) {
    const ids: string[] = []
    let pages = 0
    let pageToken: string | undefined
    do {
      if (pages++ === MAX_PAGES) throw new Error(`YouTube gave more than ${MAX_PAGES} pages of videos`)
      const page = await uploadsPage(apiKey, uploadsPlaylistId, { maxResults: PAGE_SIZE, paged: true, pageToken })
      if (!page) {
        // The uploads can only be missing from the start, when the channel has none.
        if (pages > 1) throw new Error('YouTube no longer finds the uploads, partway through them')
        return []
      }
      ids.push(...page.ids)
      pageToken = page.nextPageToken
    } while (pageToken)

    const items: NonNullable<z.infer<typeof ChannelVideos>['items']> = []
    for (let start = 0; start < ids.length; start += PAGE_SIZE) {
      const query = { part: 'snippet,status,liveStreamingDetails', id: ids.slice(start, start + PAGE_SIZE).join(','), fields: CHANNEL_VIDEO_FIELDS }
      items.push(...((await get(apiKey, 'videos', query, ChannelVideos)).items ?? []))
    }
    return items
      .filter(({ snippet, status }) => status.privacyStatus === 'public' && snippet.liveBroadcastContent !== 'upcoming')
      .map(({ id, snippet, liveStreamingDetails: details }) => ({
        id,
        title: snippet.title,
        publishedAt: new Date(snippet.publishedAt),
        liveStartedAt: details?.actualStartTime ? new Date(details.actualStartTime) : null,
      }))
  },

  // From the status alone, which a HEAD request gets without the image: 200 when YouTube has it, and 404 when it doesn't,
  // which it answers to a GET with a 120 × 90 grey placeholder.
  async hasThumbnail(videoId, signal) {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    let response: Response
    try {
      response = await fetch(thumbnailUrl(videoId), { method: 'HEAD', signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    } catch (error) {
      if (signal?.aborted) throw signal.reason
      throw new Error(`YouTube cannot be reached for a thumbnail: ${whyUnreachable(error)}`, { cause: error })
    }
    if (response.status === 200) return true
    if (response.status === 404) return false
    throw new Error(`YouTube responded to a thumbnail with ${response.status}`)
  },
}
