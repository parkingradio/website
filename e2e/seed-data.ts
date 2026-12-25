import type { components } from '../client/src/api/schema.d.ts'
import { PREVIEW_SUFFIX, STAND_IN_TRACKS } from '../server/src/radio/stand-in-tracks.ts'
import { STAND_IN_VIDEOS } from '../server/src/video/stand-in-videos.ts'

// The data seed.ts fills a database with: artists, some with a photo, and their applications, collectives of some of
// them, with their applications, and sessions and their sets, with the variety the admin pages have to handle. It's the
// same every time it's seeded, except for days, which are counted from the day it's seeded, so that the data always
// looks current: new applications and planned sessions are for the coming months, and those that are done were for past
// days.

// A profile, as the server returns it, which is also how it can be sent, as it's already cleaned up.
export type Profile = Omit<components['schemas']['Artist'], 'id' | 'createdAt' | 'createdBy' | 'updatedBy' | 'updatedAt' | 'hasPhoto' | 'collectives'>

// The longest bio the server takes (see BIO_MAX_LENGTH in server/src/artists/profile.ts).
const BIO_MAX_LENGTH = 5000

export type SeedArtist = {
  profile: Profile
  // The colour of their photo, for artists who have one.
  photo?: string
  // Whether the artist applied through the "Appliquer" form, which created them along with their first application.
  // Otherwise, a team member added them, and their applications.
  form?: true
  applications: SeedApplication[]
}

type ApplicationFields = components['schemas']['ApplicationFields']
type ApplicationDecision = components['schemas']['ApplicationDecision']

export type SeedApplication = Omit<ApplicationFields, 'dates'> & {
  // The days the artist would like to play, as how many days after the day it's seeded (before, if negative).
  days: number[]
  // What team members decided about it, which is its status unless the sets or the sessions that come from it make it
  // planned or done (see "Status" in docs/design/server/applications.md).
  decision: ApplicationDecision
  // How many days before the day it's seeded the artist sent it, or when it's seeded if it's left out. Not for the
  // application sent through the form, which is received when it's sent.
  receivedDaysAgo?: number
}

// What team members can leave out of a profile, left out, as for artists brought in from the original Google Form, or
// whom they only know by name.
const LEFT_OUT = { country: '', city: '', genres: [], bio: '', links: {}, email: null, phone: '' } satisfies Partial<Profile>

function application(days: number[], decision: ApplicationDecision, fields: Partial<SeedApplication> = {}): SeedApplication {
  return { days, decision, timeSlots: [], performanceTypes: ['dj'], otherPerformanceType: '', details: '', ...fields }
}

const EVENING = { start: '18:00', end: '22:00' }
const AFTERNOON = { start: '13:00', end: '17:00' }
const MIDDAY = { start: '11:00', end: '15:00' }

// A bio of several paragraphs, about as long as a bio can be, so that the pages show one.
const LONG_BIO = Array<string>(16)
  .fill(
    'Né à Rimouski et installé à Montréal depuis quinze ans, Fréquence Boréale passe ses nuits entre les clubs du ' +
      'Mile-End et les entrepôts de Saint-Henri. Ses sets glissent de la deep house vers la techno la plus brute, en ' +
      'passant par des disques introuvables chinés à Berlin, à Détroit et dans les sous-sols de Québec.',
  )
  .join('\n\n')
  .slice(0, BIO_MAX_LENGTH)
  .replace(/\s+\S*$/, '…')

export const SEED_ARTISTS: SeedArtist[] = [
  {
    profile: {
      name: 'Clémentine Brûlée',
      country: 'CA',
      city: 'Montréal',
      genres: ['techno', 'acid'],
      bio: "Techno acide et machines analogiques, quelque part entre Détroit et l'Est de Montréal.",
      links: { soundcloud: 'clementine-brulee', instagram: 'clementine.brulee' },
      email: 'clementine@example.com',
      phone: '514 555-0101',
    },
    photo: '#e4572e',
    applications: [
      application([45, 52], 'new', { timeSlots: [EVENING], receivedDaysAgo: 2 }),
      application([30], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 30 }),
      application([-30], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 120 }),
    ],
  },
  {
    profile: {
      name: 'Clément Brûlé',
      country: 'FR',
      city: 'Lyon',
      genres: ['house', 'disco'],
      bio: 'House filtrée et disco française.',
      links: { soundcloud: 'clementbrule' },
      email: 'clement.brule@example.com',
      phone: '+33 6 12 34 56 78',
    },
    applications: [
      application([70], 'new', { performanceTypes: ['dj', 'vinyl'], receivedDaysAgo: 5 }),
      application([30, 37], 'accepted', { receivedDaysAgo: 25 }),
    ],
  },
  {
    profile: {
      name: 'Fréquence Boréale',
      country: 'CA',
      city: 'Montréal',
      genres: ['deep-house', 'techno', 'minimal'],
      bio: LONG_BIO,
      links: {
        soundcloud: 'frequence-boreale',
        instagram: 'frequence.boreale',
        web: 'https://frequenceboreale.example.com',
        bandcamp: 'frequenceboreale',
        mixcloud: 'frequenceboreale',
        ra: 'frequenceboreale',
        youtube: 'frequenceboreale',
        spotify: '0parkingradioseed00001',
        tiktok: 'frequence.boreale',
      },
      email: 'boreale@example.com',
      phone: '438 555-0102',
    },
    photo: '#2e86ab',
    applications: [
      application([60, 61, 62, 67, 68, 69], 'accepted', {
        timeSlots: [AFTERNOON, EVENING],
        performanceTypes: ['dj', 'vinyl'],
        details: "J'aimerais faire un set de quatre heures, si c'est possible. Je peux apporter mes propres platines.",
        receivedDaysAgo: 20,
      }),
    ],
  },
  {
    profile: {
      name: 'DJ Poutine',
      country: 'CA',
      city: 'Sherbrooke',
      genres: ['baile-funk', 'footwork-juke'],
      bio: 'Baile funk et footwork, servis chauds.',
      links: { soundcloud: 'djpoutine', tiktok: 'djpoutine' },
      email: 'DJ.Poutine@Example.com',
      phone: '819 555-0105',
    },
    photo: '#f18f01',
    form: true,
    applications: [
      application([75, 82], 'new', { timeSlots: [EVENING], details: "C'est ma première candidature, j'espère que ça marche !" }),
    ],
  },
  {
    profile: {
      name: 'Mélisande',
      country: 'BE',
      city: 'Bruxelles',
      genres: ['italo', 'nu-disco', 'synthwave'],
      bio: 'Italo disco et synthés des années quatre-vingt.',
      links: { instagram: 'melisande.music', spotify: '0parkingradioseed00002' },
      email: 'melisande@example.org',
      phone: '+32 470 12 34 56',
    },
    form: true,
    applications: [application([100, 101, 102], 'new', { performanceTypes: ['dj', 'live-performance'] })],
  },
  {
    profile: {
      name: 'Kwame Asante',
      country: 'GH',
      city: 'Accra',
      genres: ['afrobeat', 'afro-house', 'amapiano'],
      bio: "Afrobeat et amapiano, d'Accra à Montréal.",
      links: { soundcloud: 'kwameasante', youtube: 'kwameasante' },
      email: 'kwame@example.com',
      phone: '+233 24 123 4567',
    },
    photo: '#3b1f2b',
    form: true,
    applications: [application([65], 'rejected', { timeSlots: [AFTERNOON], performanceTypes: ['dj', 'rap'] })],
  },
  {
    profile: {
      name: 'Rosalie Tremblay',
      country: 'CA',
      city: 'Trois-Rivières',
      genres: ['jazz', 'funk-soul'],
      bio: 'Saxophoniste et DJ, toujours entre deux disques de jazz.',
      links: { instagram: 'rosalie.tremblay' },
      email: 'rosalie.tremblay@example.com',
      phone: '819 555-0107',
    },
    form: true,
    applications: [
      application([55], 'accepted', {
        performanceTypes: ['full-band'],
        details: 'Nous sommes cinq musiciens. Avez-vous un piano ?',
      }),
    ],
  },
  {
    profile: {
      name: 'Noé Lavigne',
      ...LEFT_OUT,
      bio: "Venu par l'ancien formulaire Google, qui ne demandait ni la ville ni les liens.",
      email: 'noe.lavigne@example.com',
    },
    applications: [application([-200], 'accepted', { receivedDaysAgo: 300 })],
  },
  {
    // Known only by name.
    profile: { name: 'Marée Basse', ...LEFT_OUT },
    applications: [
      // Her set at the guest mixes was cancelled, then she was booked again for Les Nuits Basses' takeover, which was
      // cancelled too: two sets come from it.
      application([30, 60], 'accepted', { performanceTypes: ['live-performance'], receivedDaysAgo: 40 }),
      application([-180], 'accepted', { receivedDaysAgo: 280 }),
    ],
  },
  {
    profile: {
      name: 'Inès Ferreira',
      ...LEFT_OUT,
      city: 'Lisbonne',
      bio: 'Ville connue, pays inconnu.',
      email: 'ines.ferreira@example.com',
    },
    applications: [application([-150, -149], 'rejected', { receivedDaysAgo: 250 })],
  },
  {
    profile: {
      name: 'Takeshi Mori',
      ...LEFT_OUT,
      country: 'JP',
      genres: ['ambient', 'downtempo'],
      bio: 'Pays connu, ville inconnue.',
      email: 'takeshi.mori@example.com',
    },
    applications: [application([-100], 'accepted', { performanceTypes: ['live-performance'], receivedDaysAgo: 210 })],
  },
  {
    profile: {
      name: 'Bassline Gaspésie',
      ...LEFT_OUT,
      links: { soundcloud: 'basslinegaspesie' },
      bio: 'Drum & bass depuis Gaspé.',
      email: 'bassline.gaspesie@example.com',
    },
    applications: [],
  },
  {
    profile: {
      name: 'Amélie Côté',
      country: 'CA',
      city: 'Gatineau',
      genres: ['drum-and-bass', 'jungle'],
      bio: 'Jungle et drum & bass, avec des breaks plein les poches.',
      links: { soundcloud: 'ameliecote', mixcloud: 'ameliecote' },
      email: 'amelie.cote@example.com',
      phone: '819 555-0108',
    },
    photo: '#6a994e',
    applications: [
      application([20], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 60 }),
      application([-90], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 180 }),
      application([-365], 'accepted', { receivedDaysAgo: 400 }),
    ],
  },
  {
    profile: {
      name: 'Émile Gagnon',
      country: 'CA',
      city: 'Montréal',
      genres: ['hip-hop', 'rap', 'trap'],
      bio: 'Rappeur et beatmaker du Plateau.',
      links: { instagram: 'emilegagnon', youtube: 'emilegagnon', spotify: '0parkingradioseed00003' },
      email: 'emile.gagnon@example.com',
      phone: '514 555-0109',
    },
    applications: [
      application([40], 'new', { timeSlots: [AFTERNOON, EVENING], performanceTypes: ['rap'], receivedDaysAgo: 1 }),
    ],
  },
  {
    profile: {
      name: 'Sofía Ramírez',
      country: 'MX',
      city: 'Ciudad de México',
      genres: ['cumbia', 'reggaeton-latin'],
      bio: 'Cumbia rebajada et reggaeton, de Mexico à Montréal.',
      links: { soundcloud: 'sofiaramirez', instagram: 'sofia.ramirez' },
      email: 'sofia.ramirez@example.com',
      phone: '+52 55 1234 5678',
    },
    photo: '#bc4b51',
    applications: [application([85, 86], 'new', { performanceTypes: ['dj', 'vinyl'], receivedDaysAgo: 3 })],
  },
  {
    profile: {
      name: 'Hugo Bellerose',
      country: 'CH',
      city: 'Genève',
      genres: ['minimal', 'tech-house'],
      bio: 'Minimal suisse, précise comme une horloge.',
      links: { ra: 'hugobellerose' },
      email: 'hugo.bellerose@example.com',
      phone: '+41 79 123 45 67',
    },
    applications: [application([110], 'rejected', { receivedDaysAgo: 15 })],
  },
  {
    profile: {
      name: 'Maya Chen',
      country: 'US',
      city: 'New York',
      genres: ['uk-garage', 'bass', 'dubstep'],
      bio: 'UK garage and bass music from Brooklyn.',
      links: { soundcloud: 'mayachen', instagram: 'maya.chen', web: 'https://mayachen.example.com' },
      email: 'maya.chen@example.com',
      phone: '+1 718 555 0110',
    },
    photo: '#5b8e7d',
    applications: [
      application([35], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 25 }),
      application([125], 'new', { timeSlots: [EVENING], receivedDaysAgo: 4 }),
    ],
  },
  {
    profile: {
      name: 'Léa Dubois',
      country: 'FR',
      city: 'Paris',
      genres: ['electro', 'breakbeat'],
      bio: 'Électro et breakbeat, sans compromis.',
      links: { soundcloud: 'leadubois' },
      email: 'lea.dubois@example.com',
      phone: '+33 7 98 76 54 32',
    },
    applications: [application([95], 'new', { receivedDaysAgo: 6 })],
  },
  {
    profile: {
      name: 'Félix Ouellet',
      country: 'CA',
      city: 'Saguenay',
      genres: ['punk', 'indie-rock'],
      bio: 'Un groupe punk qui joue fort, très fort.',
      links: { bandcamp: 'felixouellet', instagram: 'felix.ouellet' },
      email: 'felix.ouellet@example.com',
      phone: '418 555-0111',
    },
    applications: [application([50], 'accepted', { performanceTypes: ['full-band'], receivedDaysAgo: 35 })],
  },
  {
    profile: {
      name: 'Zoé Nguyen',
      country: 'CA',
      city: 'Laval',
      genres: ['pop', 'rnb'],
      bio: 'Pop et R&B, avec des voix superposées en direct.',
      links: { instagram: 'zoe.nguyen', tiktok: 'zoenguyen' },
      email: 'zoe.nguyen@example.com',
      phone: '450 555-0113',
    },
    applications: [
      application([80], 'new', { performanceTypes: ['live-performance'], otherPerformanceType: 'Chant', receivedDaysAgo: 7 }),
    ],
  },
  {
    profile: {
      name: 'Gabriel Roy',
      country: 'CA',
      city: 'Montréal',
      genres: ['trance', 'hardcore-gabber'],
      bio: 'Trance euphorique le jour, gabber la nuit.',
      links: { soundcloud: 'gabrielroy' },
      email: 'gabriel.roy@example.com',
      phone: '514 555-0114',
    },
    applications: [application([25], 'rejected', { receivedDaysAgo: 30 })],
  },
  {
    profile: {
      name: 'Océane Lefebvre',
      country: 'CA',
      city: 'Montréal',
      genres: ['noise', 'experimental', 'leftfield'],
      bio: 'Bruit blanc, larsen et cassettes.',
      links: { bandcamp: 'oceanelefebvre' },
      email: 'oceane.lefebvre@example.com',
      phone: '514 555-0115',
    },
    photo: '#264653',
    applications: [
      application([105], 'new', {
        performanceTypes: [],
        otherPerformanceType: 'Installation sonore',
        details: 'Il me faudrait environ deux heures pour installer.',
        receivedDaysAgo: 8,
      }),
    ],
  },
  {
    profile: {
      name: 'Antoine Bergeron',
      country: 'CA',
      city: 'Longueuil',
      genres: ['house', 'tech-house'],
      bio: 'House et tech house pour les terrasses.',
      links: { instagram: 'antoine.bergeron' },
      email: 'antoine.bergeron@example.com',
      phone: '450 555-0116',
    },
    applications: [application([-45], 'accepted', { timeSlots: [MIDDAY], receivedDaysAgo: 100 })],
  },
  {
    profile: {
      name: 'Chloé Pelletier',
      country: 'CA',
      city: 'Rimouski',
      genres: ['downtempo', 'ambient'],
      bio: 'Musique pour regarder le fleuve.',
      links: { soundcloud: 'chloepelletier', bandcamp: 'chloepelletier' },
      email: 'chloe.pelletier@example.com',
      phone: '418 555-0117',
    },
    applications: [application([130, 131, 132], 'new', { timeSlots: [MIDDAY], receivedDaysAgo: 2 })],
  },
  {
    profile: {
      name: 'Olivier Fortin',
      country: 'CA',
      city: 'Montréal',
      genres: ['disco', 'funk-soul'],
      bio: 'Seulement des 45 tours.',
      links: { instagram: 'olivier.fortin' },
      email: 'olivier.fortin@example.com',
      phone: '514 555-0118',
    },
    applications: [application([15], 'accepted', { performanceTypes: ['vinyl'], receivedDaysAgo: 45 })],
  },
  {
    profile: {
      name: 'Jeanne Morin',
      country: 'CA',
      city: 'Québec',
      genres: ['techno'],
      bio: 'Techno hypnotique.',
      links: { soundcloud: 'jeannemorin' },
      email: 'jeanne.morin@example.com',
      phone: '418 555-0119',
    },
    photo: '#e9c46a',
    applications: [],
  },
  {
    profile: {
      name: 'DJ 2',
      country: 'CA',
      city: 'Montréal',
      genres: ['house'],
      bio: 'Pour vérifier que « DJ 2 » vient avant « DJ 10 ».',
      links: { soundcloud: 'dj-deux' },
      email: 'dj2@example.com',
      phone: '514 555-0120',
    },
    applications: [application([140], 'new', { receivedDaysAgo: 9 })],
  },
  {
    profile: {
      name: 'DJ 10',
      country: 'CA',
      city: 'Montréal',
      genres: ['house'],
      bio: 'Pour vérifier que « DJ 10 » vient après « DJ 2 ».',
      links: { soundcloud: 'dj-dix' },
      email: 'dj10@example.com',
      phone: '514 555-0121',
    },
    applications: [application([141], 'new', { receivedDaysAgo: 9 })],
  },
  // The guests of past guest mixes, whose sets are on SoundCloud and YouTube, known only by name.
  ...[
    ...['SIRÈNE', 'BOUMIX', 'PLUMEFEUTRE', 'lumio', 'Margot Lafleur', 'SYNTH3TIC ÉCHO', 'ORVAL', 'KALMAR', 'BRVCK', 'NUIT BLANCHE', 'Œillet', 'COMÈTE'],
    ...['ARGILE', 'Basile Ostiguy', 'LUMEN 9', 'VOLTIGE', 'Ophélie Ross', 'K-RHUM', 'SILEX', 'Nadia Belle-Île', 'FERRAILLE', 'ORAGE', 'Cassis Noir', 'TROPIQUE'],
  ].map((name) => ({
    profile: { name, ...LEFT_OUT },
    applications: [],
  })),
]

// A collective's profile, as the server returns it, without its members.
export type CollectiveProfile = Omit<
  components['schemas']['Collective'],
  'id' | 'createdAt' | 'createdBy' | 'updatedBy' | 'updatedAt' | 'hasPhoto' | 'members'
>

// One of the artists a collective applied with through the "Appliquer" form, as it sent them, and the colour of their
// photo, for those who have one.
export type SeedMember = { profile: components['schemas']['ApplicantMember']; photo?: string }

export type SeedCollective = {
  profile: CollectiveProfile
  // The colour of its photo, for collectives that have one.
  photo?: string
  // Its applications, which a team member added, but the first one of a collective that applied through the form.
  applications: SeedApplication[]
} & (
  | {
      // For a collective that a team member added, with its applications, its members, in order: artists of
      // SEED_ARTISTS, by their email, or by their name for those without one, and new artists, by their name, whom the
      // server creates along with the collective.
      members: ({ seeded: string } | { name: string })[]
      form?: undefined
    }
  | {
      // For a collective that applied through the "Appliquer" form, which created it along with its first application,
      // and its artists, all new ones, the artists it applied with, in order.
      form: SeedMember[]
      members?: undefined
    }
)

// Seeded after the artists, whom they have as members.
export const SEED_COLLECTIVES: SeedCollective[] = [
  {
    profile: {
      name: 'Onde Commune',
      country: 'CA',
      city: 'Montréal',
      description: 'Trois DJ montréalais qui jouent ensemble, à tour de rôle, des nuits entières.',
      links: { soundcloud: 'onde-commune', instagram: 'onde.commune' },
      email: 'onde.commune@example.com',
      phone: '514 555-0130',
    },
    members: [{ seeded: 'clementine@example.com' }, { seeded: 'boreale@example.com' }, { seeded: 'kwame@example.com' }],
    photo: '#ff7f51',
    applications: [
      application([58], 'accepted', {
        timeSlots: [EVENING],
        performanceTypes: ['dj'],
        otherPerformanceType: 'B2B2B',
        details: 'Nous aimerions jouer toute la soirée, chacun son tour.',
        receivedDaysAgo: 12,
      }),
    ],
  },
  {
    // With what team members can leave out left out, a member who's also in another collective, one who's known only by
    // name, and one whom the server creates with the collective. Its contact is one of its members, with the same
    // email.
    profile: { name: 'Les Nuits Basses', country: '', city: '', description: '', links: {}, email: 'kwame@example.com', phone: '' },
    members: [{ seeded: 'kwame@example.com' }, { seeded: 'Marée Basse' }, { name: 'Sable Mouvant' }],
    applications: [application([120], 'new', { performanceTypes: ['live-performance'], receivedDaysAgo: 1 })],
  },
  {
    profile: {
      name: 'Les Sœurs Ondes',
      country: 'CA',
      city: 'Québec',
      description: 'Trois synthétiseurs modulaires, une table de mixage et beaucoup de réverbération.',
      links: { bandcamp: 'soeursondes', instagram: 'soeurs.ondes' },
      email: 'soeurs.ondes@example.com',
      phone: '418 555-0103',
    },
    photo: '#a23b72',
    form: [
      {
        profile: {
          name: 'Ondine',
          country: 'CA',
          city: 'Québec',
          genres: ['ambient', 'experimental'],
          bio: 'Des nappes qui durent des heures.',
          links: { bandcamp: 'ondine-synth' },
        },
        photo: '#f18f01',
      },
      {
        profile: { name: 'Marée', country: 'CA', city: 'Lévis', genres: ['experimental'], bio: 'Des séquenceurs et des marées.', links: { instagram: 'maree.modulaire' } },
      },
      {
        profile: { name: 'Écume', country: 'FR', city: 'Brest', genres: ['ambient', 'noise'], bio: 'Bruit blanc et ressac.', links: { soundcloud: 'ecume-bruit' } },
        photo: '#c73e1d',
      },
    ],
    applications: [application([90], 'accepted', { timeSlots: [MIDDAY], performanceTypes: ['live-performance'], otherPerformanceType: 'Synthé modulaire' })],
  },
  {
    profile: {
      name: 'Collectif Béton',
      country: 'CA',
      city: 'Montréal',
      description: 'Quatre DJ, une seule règle : jamais en dessous de 140 BPM.',
      links: { instagram: 'collectif.beton', ra: 'collectifbeton' },
      email: 'beton@example.com',
      phone: '514 555-0104',
    },
    // Only its second artist has a photo.
    form: [
      { profile: { name: 'Mathis', country: 'CA', city: 'Montréal', genres: ['hard-techno'], bio: 'Toujours plus vite.', links: { soundcloud: 'mathis-beton' } } },
      {
        profile: {
          name: 'Rosalie',
          country: 'CA',
          city: 'Laval',
          genres: ['ebm-industrial', 'hard-techno'],
          bio: 'EBM, industriel et basses saturées.',
          links: { instagram: 'rosalie.beton' },
        },
        photo: '#3b1f2b',
      },
      { profile: { name: 'Kofi', country: 'CA', city: 'Montréal', genres: ['hard-techno'], bio: 'Des sets de six heures.', links: { ra: 'kofibeton' } } },
      { profile: { name: 'Yasmine', country: 'BE', city: 'Bruxelles', genres: ['ebm-industrial'], bio: 'Bruxelles, 150 BPM.', links: { soundcloud: 'yasmine-beton' } } },
    ],
    applications: [
      application([30, 31], 'accepted', { timeSlots: [EVENING] }),
      application([-60], 'accepted', { timeSlots: [EVENING], receivedDaysAgo: 150 }),
    ],
  },
  {
    profile: {
      name: 'Radio Dub Laurentides',
      country: 'CA',
      city: 'Saint-Jérôme',
      description: 'Un sound system, un seul membre, beaucoup de basses.',
      links: { mixcloud: 'radiodublaurentides' },
      email: 'dub.laurentides@example.com',
      phone: '450 555-0112',
    },
    members: [{ name: 'Jah Pierre' }],
    photo: '#7d5ba6',
    applications: [application([-10], 'new', { timeSlots: [MIDDAY, AFTERNOON], receivedDaysAgo: 90 })],
  },
  {
    // Known only by name, from its past takeover, with its artists, who are new, known by name too.
    profile: { name: 'Saut de Clôture', country: '', city: '', description: '', links: {}, email: null, phone: '' },
    members: [{ name: 'Grillage' }, { name: 'Pied-de-Biche' }],
    applications: [],
  },
  // Collectives known only by name, from their past takeovers, whose sets are on SoundCloud and YouTube, with their
  // artists, known by name too.
  {
    profile: { name: 'Haie Vive', country: '', city: '', description: '', links: {}, email: null, phone: '' },
    members: [{ name: 'MIRO VELANE' }, { name: 'NOX BRUMAL' }, { name: 'TERRAFORMEUSE' }],
    applications: [],
  },
  {
    profile: { name: 'PANKRAT', country: '', city: '', description: '', links: {}, email: null, phone: '' },
    members: [{ name: 'Reinette Jr' }, { name: 'Talia' }, { name: 'Gaspard Rivet' }],
    applications: [],
  },
]

type Status = components['schemas']['SessionStatus']
type SessionType = components['schemas']['SessionType']
type SetFields = components['schemas']['SetFields']

export type SeedSet = Pick<SetFields, 'durationMinutes'> &
  Partial<Pick<SetFields, 'performanceTypes' | 'otherPerformanceType' | 'genres' | 'tracklist'>> & {
    // The artists who played it, in order: artists of SEED_ARTISTS by their email, or artists without one, e.g. those of
    // a collective, by their name.
    performers: string[]
    // The video's id on YouTube, which isn't checked against YouTube.
    youtubeVideo?: string
    // The link to its track, which only the stand-in for SoundCloud finds (see `seed` in seed.ts): one of its real tracks
    // (see `recorded`), or one it makes up, which only has a preview when it ends with PREVIEW_SUFFIX.
    soundcloudTrack?: string
    // Whether it's in the radio's rotation of sets, in the order the sets come in here.
    rotation?: boolean
    // Whether it's one of the team's staff picks, its ℗picks, which only a set with both a track and a video can be made.
    staffPick?: boolean
    // Whether it's unlisted.
    unlisted?: boolean
    // The applications the set comes from, each one of its performers', at most one per performer, each by its days
    // (see `SeedApplication`), which tell it from their other applications.
    applications?: number[][]
    status: Status
  }

export type SeedSession = {
  type: SessionType
  // For a takeover, its collective, by its email, or by its name for one without.
  takeover?: string
  // For a takeover, the application it comes from, its collective's, by its days (see `SeedApplication`), which tell it
  // from the collective's other applications.
  application?: number[]
  // Its own name, which replaces the one its type gives it.
  name?: string
  // The event's id on RA, which isn't checked against RA.
  raEvent?: string
  // Its own description, which replaces the one its type gives it.
  description?: string
  // The colour of its flyer, for sessions that have one.
  flyer?: string
  // The day it starts, as how many days after the day it's seeded (before, if negative), in Québec, and the time it
  // starts there, or nothing for a session whose date isn't known yet.
  when?: { day: number; start: string }
  durationMinutes: number
  status: Status
  // Whether it's announced, once it's added, which it needs a date for.
  announced?: true
  // Its assignees: the team member the seed logs in as, or the two others, as staff or a resident (see `seed`), or none.
  assignees?: ('seeder' | 'staff' | 'resident')[]
  // In order. Each set is given its status once it's added, then the session its own (planned ones are left as they
  // are). Cancelling the session cancels them all, and marking it as done marks those that are planned done. Meanwhile,
  // its status follows its sets' (see "Status" in docs/design/server/sessions.md): it's done once none of them is
  // planned and one is done, and planned again when one that's planned is added. So a planned session can't be seeded
  // with sets that are all done or cancelled, at least one done: it would end up done.
  sets: SeedSet[]
}

// A set of an hour of a past session, as a DJ, with its track, one of the real ones the stand-in for SoundCloud knows,
// by the end of its link, "https://soundcloud.com/parkingdotradio/<track>", its video on YouTube, one of the real ones the
// stand-in for YouTube lists, and its genres, if any.
function recorded(performer: string, track: string, youtubeVideo: string, genres: SetFields['genres'] = []): SeedSet {
  const soundcloudTrack = `https://soundcloud.com/parkingdotradio/${track}`
  if (!STAND_IN_TRACKS.some(({ link }) => link === soundcloudTrack)) throw new Error(`${soundcloudTrack} isn't one of STAND_IN_TRACKS`)
  if (!STAND_IN_VIDEOS.some(({ id }) => id === youtubeVideo)) throw new Error(`${youtubeVideo} isn't one of STAND_IN_VIDEOS`)
  return { performers: [performer], durationMinutes: 60, performanceTypes: ['dj'], genres, youtubeVideo, soundcloudTrack, status: 'done' }
}

// A set of an hour of a past session, as a DJ, by `performers`, made up like every other artist of the seed's, recorded
// only on YouTube, with one of the real videos the stand-in for YouTube lists, under a title made up after the set, so
// that its cover shows, and its genres, if any.
function filmed(performers: string[], youtubeVideo: string, genres: SetFields['genres'] = []): SeedSet {
  if (!STAND_IN_VIDEOS.some(({ id }) => id === youtubeVideo)) throw new Error(`${youtubeVideo} isn't one of STAND_IN_VIDEOS`)
  return { performers, durationMinutes: 60, performanceTypes: ['dj'], genres, youtubeVideo, status: 'done' }
}

// A set's tracklist, made up, with tracks that aren't known, one that starts with a number, and one that takes several
// lines on a phone.
const TRACKLIST = [
  'Marée Basse - Écume (Intro)',
  'ID - ID',
  'Lac Mégot - Boule à facettes [Quai 9]',
  'Odile & the Tides - Hold the Shore',
  '808 Rivières - Crue',
  'Basse-Ville Disco Club - Rue Saint-Joseph (Extended Mix)',
  'Nadia Brisant - Sel',
  'Les Débardeurs - Quart de nuit (Marée Basse Remix) [Entrepôt Records]',
  'ID - ID',
  'Phare Ouest - Signal',
  "Odile & the Tides feat. L'Orchestre des Écluses de la Rivière Saint-Charles - Undertow (Basse-Ville Disco Club's Late Night at the Harbour Extended Dub) [Quai 9]",
  'Corail - Récif',
  'Lac Mégot - Jeudi, 4 h',
  'Vasière - Pelican Theme',
  'ID - ID (Nadia Brisant Edit)',
  'Marée Basse - Écume (Reprise)',
]

// A past session of 3 hours, announced, at 20:00 `day` days ago, guest mixes or else `takeover`'s, with its `sets`, in
// the radio's rotation of sets unless it's said otherwise.
function played(day: number, sets: SeedSet[], { takeover, rotation = true }: { takeover?: string; rotation?: boolean } = {}): SeedSession {
  return {
    type: takeover ? 'takeover' : 'guest-mixes',
    takeover,
    announced: true,
    when: { day: -day, start: '20:00' },
    durationMinutes: 180,
    status: 'done',
    sets: sets.map((set) => ({ ...set, rotation })),
  }
}

// The sessions start and end clear of 2:00 to 3:00, when clocks change: on those nights, their times could be skipped or
// happen twice. Some of them, past and upcoming, are the seed's team member's, some the staff's or the resident's of
// the seed, one both the seed's team member's and the resident's, and the others have no assignee, among which upcoming
// ones, which Calendrier says need one.
export const SEED_SESSIONS: SeedSession[] = [
  // Onde Commune's takeover, announced: its three artists, one after the other, the first of whom applied for it on her
  // own.
  {
    type: 'takeover',
    takeover: 'onde.commune@example.com',
    announced: true,
    raEvent: '2201001',
    assignees: ['seeder'],
    description: 'ONDE COMMUNE TAKEOVER\n\nTrois artistes, trois heures\u00a0: techno, acid et house.\n\nLIVE STREAMING FROM QUÉBEC CITY. SPACE OPEN TO PUBLIC',
    flyer: '#2a9d8f',
    when: { day: -30, start: '20:00' },
    durationMinutes: 180,
    status: 'done',
    sets: [
      {
        performers: ['clementine@example.com'],
        durationMinutes: 60,
        performanceTypes: ['dj'],
        genres: ['techno', 'acid'],
        youtubeVideo: 'oNdEcOmMuN1',
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/onde-commune-clementine-brulee',
        rotation: true,
        applications: [[-30]],
        status: 'done',
      },
      // One that can be added to the rotation, but isn't in it.
      {
        performers: ['boreale@example.com'],
        durationMinutes: 60,
        performanceTypes: ['vinyl'],
        genres: ['house'],
        youtubeVideo: 'oNdEcOmMuN2',
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/onde-commune-frequence-boreale',
        status: 'done',
      },
      // In the rotation, but skipped, since only a preview of its track can be played.
      {
        performers: ['kwame@example.com'],
        durationMinutes: 60,
        performanceTypes: ['dj'],
        genres: ['afro-house', 'amapiano'],
        youtubeVideo: 'oNdEcOmMuN3',
        soundcloudTrack: `https://soundcloud.com/parkingdotradio/onde-commune-kwame-asante${PREVIEW_SUFFIX}`,
        rotation: true,
        status: 'done',
      },
    ],
  },
  // Past sessions whose sets are on SoundCloud, with Parking Radio's real tracks, and on YouTube.
  // Some have genres, up to four, which take more than a line in Rotation radio's column of genres (MIRO VELANE's), and
  // some don't.
  played(
    80,
    [
      recorded('MIRO VELANE', 'jeysyano', 'ktTsEHfsQdA', ['techno', 'hard-techno', 'acid', 'ebm-industrial']),
      recorded('NOX BRUMAL', 'lexferenda', '00hn04sElAs', ['ambient', 'experimental']),
      // A staff pick, as are 7 other sets of the announced sessions, as many as the public is shown at a time, so that
      // it's shown them all, whatever the week, and the guest's set of BÉTON 140, which it's never shown, since its
      // session isn't announced.
      { ...recorded('TERRAFORMEUSE', 'softwarewolfe', '1HUqys2m2fU'), staffPick: true },
    ],
    { takeover: 'Haie Vive' },
  ),
  played(52, [
    { ...recorded('SIRÈNE', 'deneb', 'JZSPYmZZ_1U', ['house', 'disco']), staffPick: true, tracklist: TRACKLIST },
    recorded('BOUMIX', 'boomy', 'I40svMNkmdM'),
    { ...recorded('PLUMEFEUTRE', 'crissemarqueur', '6Cyve922ib4', ['electro']), staffPick: true },
  ]),
  played(44, [
    recorded('lumio', 'esile', 'ZRyaKC8S4aI', ['downtempo']),
    recorded('Margot Lafleur', 'chloelallouz', 'imjJl6feoM0'),
    { ...recorded('SYNTH3TIC ÉCHO', 'simulat3dhuman', 'fKOHZ10XrIQ', ['synthwave', 'italo']), staffPick: true },
  ]),
  // Whose sets can be added to the rotation, but aren't in it.
  played(
    43,
    [
      recorded('ORVAL', 'omizs', 'iyiDOPQH6AA', ['ambient', 'techno']),
      { ...recorded('KALMAR', 'palmeer', 'PmFA8bW89W8', ['house', 'minimal']), staffPick: true },
      recorded('BRVCK', 'chvck', 'SnMkR1Rwz7o', ['breakbeat']),
    ],
    { rotation: false },
  ),
  played(
    33,
    [
      { ...recorded('Reinette Jr', 'queeniejr-20261029', 'kLcswPJayeo', ['house', 'disco']), staffPick: true },
      // Two genres that fit on a line in Rotation radio's column of genres, with little room to spare, which
      // tests/rotation.spec.ts relies on.
      { ...recorded('Talia', 'vayia', '9LRBWCfX5iY', ['tech-house', 'deep-house']), staffPick: true },
      recorded('Gaspard Rivet', 'mizen', 'IT57ovDzKzo'),
    ],
    { takeover: 'PANKRAT' },
  ),
  // Whose sets aren't in the rotation: two artists back to back, whose genres aren't those that tests/rotation.spec.ts
  // looks for among the sets that can be added, and one whose set is only on SoundCloud, which can't be added to the
  // rotation, and which Archives shows without a cover. Then an unlisted one, which only the event still has, though it
  // has what being in the rotation and in Archives takes.
  played(
    24,
    [
      { ...recorded('NUIT BLANCHE', 'mayb', 'V6ydTaH4Uls', ['jungle', 'drum-and-bass']), performers: ['NUIT BLANCHE', 'Œillet'], staffPick: true },
      { performers: ['COMÈTE'], durationMinutes: 60, performanceTypes: ['dj'], genres: ['reggae-dub'], soundcloudTrack: 'https://soundcloud.com/parkingdotradio/alexmorin', status: 'done' },
      {
        performers: ['Basile Ostiguy'],
        durationMinutes: 60,
        performanceTypes: ['dj'],
        genres: ['jazz'],
        youtubeVideo: 'uNlIsTeDsE1',
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/basile-ostiguy',
        unlisted: true,
        status: 'done',
      },
    ],
    { rotation: false },
  ),
  // Older sessions whose sets are only on YouTube, and so neither in the rotation nor ℗picks, so that Archives has more
  // sets, over more months, a takeover's and a back-to-back among them.
  played(
    66,
    [
      filmed(['ARGILE'], 'xtcSKJvnbDQ', ['techno', 'minimal']),
      filmed(['Basile Ostiguy'], '2Lcd64A7zQY', ['jazz', 'funk-soul']),
      filmed(['LUMEN 9'], 's-TFQqGOvKM', ['electro']),
    ],
    { rotation: false },
  ),
  played(
    95,
    [
      filmed(['Grillage'], '_W2IQQBrfpk', ['hard-techno']),
      filmed(['Pied-de-Biche'], 'eitgsdY51jI', ['ebm-industrial', 'noise']),
      filmed(['Grillage', 'Pied-de-Biche'], 'IMIVOLH6FYE', ['hard-techno', 'trance']),
    ],
    { takeover: 'Saut de Clôture', rotation: false },
  ),
  played(
    110,
    [
      filmed(['VOLTIGE'], 'c36Vyuu9-vs', ['drum-and-bass', 'jungle']),
      filmed(['Ophélie Ross'], 'xVLcZLWPhB0', ['ambient']),
      filmed(['K-RHUM'], '124UES66Qf0', ['dancehall', 'reggae-dub']),
    ],
    { rotation: false },
  ),
  played(
    140,
    [
      filmed(['SILEX'], '7nF2PsY40FY', ['breakbeat', 'uk-garage']),
      filmed(['Nadia Belle-Île'], 'DlUUM_EEfQY', ['house', 'disco']),
      filmed(['FERRAILLE'], '6_w1nA3WKmY', ['hardcore-gabber']),
    ],
    { rotation: false },
  ),
  played(
    170,
    [
      filmed(['ORAGE'], 'rTcM458fOx8', ['bass', 'dubstep']),
      filmed(['Cassis Noir'], 'YdPqIKpH5-E', ['afrobeat', 'amapiano']),
      filmed(['TROPIQUE'], 'Rpm1O04Sy7M', ['cumbia', 'reggaeton-latin']),
    ],
    { rotation: false },
  ),
  // Collectif Béton's takeover, which comes from its application, with a name of its own: a guest who isn't one of its
  // artists, then two of its artists together, until after midnight.
  {
    type: 'takeover',
    takeover: 'beton@example.com',
    application: [-60],
    name: 'BÉTON 140',
    assignees: ['staff'],
    when: { day: -60, start: '20:30' },
    durationMinutes: 300,
    status: 'done',
    sets: [
      {
        performers: ['DJ.Poutine@Example.com'],
        durationMinutes: 90,
        performanceTypes: ['dj'],
        youtubeVideo: 'bEtOnGuEsT1',
        soundcloudTrack: 'https://soundcloud.com/parkingdotradio/beton-140-dj-poutine',
        staffPick: true,
        status: 'done',
      },
      {
        performers: ['Mathis', 'Rosalie'],
        durationMinutes: 210,
        performanceTypes: ['live-performance'],
        otherPerformanceType: 'B2B machines',
        genres: ['hard-techno', 'ebm-industrial'],
        youtubeVideo: 'bEtOn140aaa',
        status: 'done',
      },
    ],
  },
  // Without links, but from its collective's application.
  {
    type: 'takeover',
    takeover: 'dub.laurentides@example.com',
    application: [-10],
    when: { day: -10, start: '14:00' },
    assignees: ['seeder'],
    durationMinutes: 120,
    status: 'done',
    sets: [{ performers: ['Jah Pierre'], durationMinutes: 120, status: 'done' }],
  },
  // The takeover of a collective without an email, from long ago, back to back.
  {
    type: 'takeover',
    takeover: 'Saut de Clôture',
    when: { day: -120, start: '19:00' },
    durationMinutes: 120,
    status: 'done',
    sets: [{ performers: ['Grillage', 'Pied-de-Biche'], durationMinutes: 120, performanceTypes: ['dj'], status: 'done' }],
  },
  // An evening of guest mixes, which two sets fill, the first a back-to-back of two artists who applied separately,
  // which comes from both their applications, then a cancelled set they replaced, moved after them, whose duration was
  // removed, so that it doesn't count.
  {
    type: 'guest-mixes',
    when: { day: 30, start: '21:00' },
    assignees: ['seeder', 'resident'],
    durationMinutes: 150,
    status: 'planned',
    sets: [
      {
        performers: ['clementine@example.com', 'clement.brule@example.com'],
        durationMinutes: 90,
        performanceTypes: ['dj'],
        applications: [[30], [30, 37]],
        status: 'planned',
      },
      { performers: ['kwame@example.com'], durationMinutes: 60, performanceTypes: ['dj'], genres: ['deep-house'], status: 'planned' },
      { performers: ['Marée Basse'], durationMinutes: null, performanceTypes: ['live-performance'], applications: [[30, 60]], status: 'cancelled' },
    ],
  },
  // A takeover put together before its date is known, whose last set's duration isn't known either, which comes from its
  // collective's application, which it makes planned without a date.
  {
    type: 'takeover',
    takeover: 'soeurs.ondes@example.com',
    application: [90],
    assignees: ['resident'],
    durationMinutes: 180,
    status: 'planned',
    sets: [
      { performers: ['Ondine'], durationMinutes: 60, performanceTypes: ['live-performance'], otherPerformanceType: 'Synthé modulaire', genres: ['ambient'], status: 'planned' },
      { performers: ['Marée'], durationMinutes: 60, performanceTypes: ['live-performance'], genres: ['experimental'], status: 'planned' },
      { performers: ['Écume'], durationMinutes: null, status: 'planned' },
    ],
  },
  // An evening whose sets are being changed: they add up to more than it, which its page says (see "Sets' order" in
  // docs/design/server/sessions.md). It has no description, which its type doesn't give. Its first set comes from its
  // artist's accepted application, which it makes planned.
  {
    type: 'other',
    name: 'SOIRÉE À REVOIR',
    assignees: ['staff'],
    when: { day: 45, start: '20:00' },
    durationMinutes: 120,
    status: 'planned',
    sets: [
      { performers: ['boreale@example.com'], durationMinutes: 60, performanceTypes: ['vinyl'], applications: [[60, 61, 62, 67, 68, 69]], status: 'planned' },
      { performers: ['Ondine'], durationMinutes: 45, performanceTypes: ['live-performance'], status: 'planned' },
      { performers: ['Jah Pierre'], durationMinutes: 30, status: 'planned' },
    ],
  },
  // Les Nuits Basses' takeover, cancelled, which cancelled its sets, though it stays announced.
  {
    type: 'takeover',
    takeover: 'kwame@example.com',
    announced: true,
    raEvent: '2302002',
    when: { day: 60, start: '20:00' },
    assignees: ['seeder'],
    durationMinutes: 120,
    status: 'cancelled',
    sets: [
      { performers: ['Sable Mouvant'], durationMinutes: 60, status: 'planned' },
      { performers: ['Marée Basse'], durationMinutes: 60, applications: [[30, 60]], status: 'planned' },
    ],
  },
  // A marathon, which one session is, coming up, over three days: from 18:00 to 1:00 two days later, 31 hours, unless the
  // clocks change in between, with a few of its sets planned.
  {
    type: 'other',
    name: 'MARATHON MODULAIRE',
    when: { day: 75, start: '18:00' },
    durationMinutes: 31 * 60,
    status: 'planned',
    sets: [
      { performers: ['Ondine'], durationMinutes: 180, performanceTypes: ['live-performance'], otherPerformanceType: 'Synthé modulaire', status: 'planned' },
      { performers: ['Marée'], durationMinutes: 180, performanceTypes: ['live-performance'], genres: ['ambient'], status: 'planned' },
    ],
  },
  // A live performance, coming up and announced, with its own description, but no flyer yet.
  {
    type: 'live-performance',
    announced: true,
    description: 'Ondine au synthé modulaire, une heure en direct du parking.',
    when: { day: 15, start: '20:00' },
    assignees: ['seeder'],
    durationMinutes: 60,
    status: 'planned',
    sets: [{ performers: ['Ondine'], durationMinutes: 60, performanceTypes: ['live-performance'], otherPerformanceType: 'Synthé modulaire', status: 'planned' }],
  },
  // A synth meetup, which has no sets, and has the description its type gives it, with a flyer.
  {
    type: 'synth-meetup',
    flyer: '#f4a261',
    when: { day: -20, start: '18:00' },
    assignees: ['resident'],
    durationMinutes: 180,
    status: 'done',
    sets: [],
  },
  // Upcoming synth meetups, announced, so that Synth Meetups lists them: one with its event on RA and a flyer, in two
  // days, so that it's in Programmation's "cette semaine", the other with neither.
  {
    type: 'synth-meetup',
    announced: true,
    raEvent: '2403003',
    flyer: '#e9c46a',
    when: { day: 2, start: '18:00' },
    assignees: ['staff'],
    durationMinutes: 180,
    status: 'planned',
    sets: [],
  },
  {
    type: 'synth-meetup',
    announced: true,
    when: { day: 22, start: '18:00' },
    durationMinutes: 180,
    status: 'planned',
    sets: [],
  },
]

// An unavailability of the seed's calendar feed, as days after the day it's seeded, in Québec, and times there, or whole
// days without them, from `from`, included, to `to`, excluded. With `approval`, the reason its conflict is approved.
export type SeedUnavailability = { from: { day: number; time?: string }; to: { day: number; time?: string }; title: string; approval?: string }

// The seed's calendar feed, which the stand-in for calendars gives (see "Calendar feeds" in the README), with the
// sessions seeded with it: a guest's stay during the guest mixes 30 days later, whose DJ is the guest, which is
// approved, the gear lent out during the live performance 15 days later, and a private workshop during the synth meetup
// 22 days later, which need settling.
export const SEED_FEED: { name: string; unavailabilities: SeedUnavailability[] } = {
  name: 'Séjours et réservations (démo)',
  unavailabilities: [
    { from: { day: 29, time: '15:00' }, to: { day: 31, time: '11:00' }, title: 'Séjour', approval: "L'artiste est l'invité qui séjourne au studio" },
    { from: { day: 15 }, to: { day: 16 }, title: 'Matériel prêté' },
    { from: { day: 22, time: '17:00' }, to: { day: 22, time: '19:00' }, title: 'Atelier privé' },
  ],
}
