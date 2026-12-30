import type { FastifyBaseLogger } from 'fastify'
import { pause } from '../core/pause.js'
import type { YouTubeStandIn } from '../video/youtube-stand-in.js'
import type { DiscordStandIn } from './stand-in.js'

// The messages made up in the chats of the stand-ins for Discord and YouTube, in development, so that « En direct » shows
// the relay copying both ways (see "The chat" in the README): in #chat all the time, and in YouTube's while a simulated live
// is on.

// How long after a message the next one comes, on each side: anything between these.
const SHORTEST_MS = 4_000
const LONGEST_MS = 12_000

// From made-up names, over and over, in order. Some show what the relay does with e.g. an emoji, a mention, or a message from
// a visitor of Home, which WidgetBot writes. They're short, so that even their copies take a line or two in the chats' boxes.
export const ON_DISCORD: readonly { author: string; text: string; bot?: true }[] = [
  { author: 'marc.ondes', text: 'Salut tout le monde' },
  { author: 'nuitblanche', text: 'Le son est vraiment bon ce soir 🔥' },
  { author: 'WidgetBot', text: 'Bonsoir de Limoilou !', bot: true },
  { author: 'tuyau.creve', text: '@marc.ondes tu passes au studio ?' },
  { author: 'marc.ondes', text: "J'arrive dans 20 minutes" },
  { author: 'cassette90', text: 'Ce morceau-là, quel souvenir' },
  { author: 'nuitblanche', text: 'haha, moi aussi' },
  { author: 'tuyau.creve', text: 'Quelqu’un a le nom de la track ?' },
  { author: 'WidgetBot', text: 'Je découvre la radio, je reste !', bot: true },
  { author: 'cassette90', text: 'La transition 👌👌' },
]
export const ON_YOUTUBE: readonly { author: string; text: string }[] = [
  { author: 'Léa Tremplin', text: 'Allo de Rimouski !' },
  { author: 'Bruit de fond', text: 'Enfin un direct, je l’attendais' },
  { author: 'Sam la Basse', text: '🎧🎧🎧' },
  { author: 'Léa Tremplin', text: '@Bruit de fond moi aussi !' },
  { author: 'Oscilla', text: "C'est quoi le synthé à gauche ?" },
  { author: 'Sam la Basse', text: 'Cette ligne de basse 😮‍💨' },
  { author: 'Bruit de fond', text: 'Le set va être dans les archives ?' },
  { author: 'Oscilla', text: 'Désolé pour les voisins' },
  { author: 'Léa Tremplin', text: 'Bravo la gang ❤️' },
]

type Options = {
  // The stand-ins, or null for each one that the server doesn't use.
  discord: Pick<DiscordStandIn, 'write'> | null
  youtube: Pick<YouTubeStandIn, 'writeInChat'> | null
  on: boolean
  log: FastifyBaseLogger
}

// Writes them once started, until it stops. Only while BOTH services are simulated: with the real YouTube channel, the relay
// would copy those of the simulated #chat to the chat of a real live, in public, as Parking Radio, and with the real Discord,
// those of a simulated live to the real #chat.
export function madeUpMessages({ discord, youtube, on, log }: Options) {
  const stopping = new AbortController()
  let running: Promise<unknown> = Promise.resolve()

  async function goOn<Message>(messages: readonly Message[], write: (message: Message) => void) {
    for (let next = 0; ; next = (next + 1) % messages.length) {
      await pause(SHORTEST_MS + Math.random() * (LONGEST_MS - SHORTEST_MS), stopping.signal)
      if (stopping.signal.aborted) return
      write(messages[next])
    }
  }

  return {
    start() {
      if (!on || !discord || !youtube) return
      log.info('Writing made-up messages in the chats of the stand-ins (STAND_IN_MESSAGES)')
      running = Promise.all([
        goOn(ON_DISCORD, discord.write),
        // Nothing without a live.
        goOn(ON_YOUTUBE, youtube.writeInChat),
      ])
    },

    stop() {
      stopping.abort()
    },

    async stopped() {
      await running
    },
  }
}
