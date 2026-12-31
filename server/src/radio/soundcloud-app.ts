import { errorCode } from '../api/errors.js'
import { SoundCloudError, SoundCloudStatusError, SoundCloudUnreachable } from './soundcloud.js'
import type { SoundCloudClient, SoundCloudCredentials } from './soundcloud.js'
import type { SoundCloudCredentialsStore, StoredSoundCloudCredentials } from './soundcloud-credentials.js'

// The SoundCloud app the server reads SoundCloud through, whose credentials are entered on the admin pages (see "The
// SoundCloud app" in docs/design/server/radio.md): the radio reads the tracks of its sets, and gets their streams, through
// it, and sets resolve their tracks through it. They share the client for the credentials that were entered
// last, so that it only needs one token, since SoundCloud limits how many an app can get.

export const NO_CREDENTIALS = 'The credentials of the SoundCloud app have not been entered yet'

// Thrown when SoundCloud has to be asked something before the credentials have been entered.
export class NoSoundCloudCredentials extends Error {
  constructor() {
    super(NO_CREDENTIALS)
  }
}

// Why reading a track failed, as it's kept and shown to the team: only the server's own messages, which never quote what
// SoundCloud answered, since it could have a secret.
export function soundCloudError(error: unknown): string {
  if (error instanceof NoSoundCloudCredentials) return NO_CREDENTIALS
  if (error instanceof SoundCloudStatusError) return error.message
  if (error instanceof SoundCloudUnreachable && error.timedOut) return "SoundCloud didn't answer in time"
  return "SoundCloud can't be reached, or answered unexpectedly"
}

// Why asking SoundCloud something failed, as every such failure is logged: all that's known of it, but no link, token or
// secret, nor what SoundCloud answered (see Logs in docs/design/server/README.md). So an error that isn't the server's own,
// e.g. the database's, only gives its class and its code, since its message can have any of those.
export function soundCloudFailure(error: unknown): { error: string; rateLimit?: Record<string, string> } {
  if (error instanceof SoundCloudUnreachable) {
    if (error.timedOut) return { error: `SoundCloud didn't answer ${error.path} in time` }
    return { error: `SoundCloud can't be reached for ${error.path}${error.code ? `: ${error.code}` : ''}` }
  }
  if (error instanceof SoundCloudStatusError) return { error: error.message, rateLimit: error.rateLimit }
  if (error instanceof SoundCloudError || error instanceof NoSoundCloudCredentials) return { error: error.message }
  const code = errorCode(error)
  return { error: `Unexpected error: ${error instanceof Error ? error.constructor.name : typeof error}${code ? ` (${code})` : ''}` }
}

// The level to log it at: a warning when it's temporary, and otherwise an error, so that someone is alerted (see Logs in
// docs/design/server/README.md).
export function soundCloudLevel(error: unknown): 'warn' | 'error' {
  const temporary = error instanceof SoundCloudUnreachable || (error instanceof SoundCloudStatusError && (error.status === 429 || error.status >= 500))
  return temporary ? 'warn' : 'error'
}

// The credentials that were entered, and the client that uses them.
export type EnteredApp = { credentials: StoredSoundCloudCredentials; client: SoundCloudClient }

export type SoundCloudApp = {
  // Builds a client for SoundCloud that uses the credentials it's given, e.g. to check them.
  newClient: (credentials: SoundCloudCredentials) => SoundCloudClient
  // Saves the credentials, and uses `client`, which uses them, from now on.
  save(credentials: StoredSoundCloudCredentials, client: SoundCloudClient): Promise<void>
  // The credentials that were entered, or null until they are. They're loaded every time, so that every server picks up
  // a change. Credentials loaded before newer ones were saved, by a request that was already under way, are ignored.
  credentials(): Promise<StoredSoundCloudCredentials | null>
  // The credentials that were entered, as `credentials` loads them, with their client, or null until they are.
  entered(): Promise<EnteredApp | null>
  // The client of the credentials that were entered, as `credentials` loads them. Throws a NoSoundCloudCredentials until
  // they are.
  client(): Promise<SoundCloudClient>
  // The id of the track a link to it on soundcloud.com leads to, or null when SoundCloud shows no track there. Throws a
  // NoSoundCloudCredentials until the credentials are entered, or SoundCloud's error.
  resolveTrack(link: string): Promise<string | null>
}

// Only keeps what it's given until it's used, so that it can be built without a database, e.g. by generate-openapi.ts.
export function soundCloudApp(newClient: SoundCloudApp['newClient'], store: SoundCloudCredentialsStore): SoundCloudApp {
  // The credentials that were entered last, with their client, which is replaced whenever they change.
  let last: EnteredApp | null = null

  function sameCredentials(a: SoundCloudCredentials, b: SoundCloudCredentials): boolean {
    return a.clientId === b.clientId && a.clientSecret === b.clientSecret
  }

  async function current(): Promise<EnteredApp | null> {
    const loaded = await store.load()
    if (!loaded) return null
    if (last && last.credentials.updatedAt > loaded.updatedAt) return last
    // The same credentials, entered again, keep their client, and its token.
    last = { credentials: loaded, client: last && sameCredentials(last.credentials, loaded) ? last.client : newClient(loaded) }
    return last
  }

  const app: SoundCloudApp = {
    newClient,

    async save(saved, client) {
      await store.save(saved)
      last = { credentials: saved, client }
    },

    credentials: async () => (await current())?.credentials ?? null,

    entered: current,

    async client() {
      const entered = await current()
      if (!entered) throw new NoSoundCloudCredentials()
      return entered.client
    },

    resolveTrack: async (link) => (await app.client()).resolveTrack(link),
  }
  return app
}
