# Parking Radio

Parking Radio is an independent non-profit radio whose goal is to promote underground artists and their
music, and to provide a professional grade diffusion platform for their performances.

This web app implements both the user-visible web site for the radio and also provides tools to administer
various aspects of the project, such as managing bookings, helping schedule upcoming diffusion sessions, etc.

## General Technological Choices and Deployment

The web app is implemented in full-stack Javascript talking to a PostgreSQL database. We produce a Docker
image that contains the server itself. In production, we have a Docker Compose stack that layers a Nginx
reverse proxy on top of the server container.

The Postgres database is hosted on Amazon RDS.

Deployment is done via Terraform. See [docs/deployment.md](docs/deployment.md) for how to bootstrap,
apply, and deploy new versions.

## Site Design

See [docs/design](docs/design/README.md) for the design of the site: the server, area by area, including its API,
and the client, page by page.

## Development

The app is an npm-workspaces monorepo: `client` (Vite + React), `server` (Fastify, talking to Postgres via Drizzle) and
`e2e`, which holds the browser tests, and the seed data they run against (see "Seed data" below). The client's types for
the API are generated from the server's schemas (see "Testing and building" below, and
[docs/design](docs/design/README.md)).

The server's code, in `server/src`, has a folder for each area of the [server's design](docs/design/server/README.md),
plus `site` for serving the client, `/healthz` and `/api/config`. What the areas share is in `core`, `api` and `db`, and
what every photo and flyer shares in `images`.

### Prerequisites

- Node.js, matching the version in `.nvmrc` (use `nvm use` if you have nvm installed)
- Docker, for running Postgres locally

### Setup

```sh
npm install
cp .env.example .env
npm run db:up      # starts a local Postgres container
```

### Running

```sh
npm run dev
```

This starts the Vite dev server at http://localhost:5173 and the Fastify server at http://localhost:3000, unless `.env`
says otherwise (see "Several checkouts" below).

To log in to the admin pages at http://localhost:5173/admin, add yourself to the team, as an admin, with `create-admin`
once the server has started (it creates the database's tables when it starts). This prints a link where you choose your
password:

```sh
npm run create-admin -w server -- you@example.com
```

Running it again for an existing team member gives a link that resets their password, without changing their role. The
seed also gives the team a login for each role (see "Seed data" below). Logging in, like applying through the
"Appliquer" form, takes a Cloudflare Turnstile token, which the browser gets from Cloudflare, and the server checks with
it: both need Cloudflare to be reachable, and use the Turnstile test keys from `.env.example`, which let everyone
through.

### Seed data

With `npm run dev` running, fill the dev database with artists, their photos and their applications, collectives of some
of them, with their applications, and sessions and their sets, of every kind the admin pages and the public pages have to
show (see `e2e/seed-data.ts`):

```sh
npm run seed
```

It gives the team a login for each role, all with the password `test1234`: `admin@example.com`, an admin,
`staff@example.com`, staff, and `resident@example.com`, a resident, so that the admin pages can be tried as each. It
creates them with `create-admin`, gives staff and the resident their role, then their password, and leaves those who
have chosen theirs as they are, roles and passwords included. Since it acts as `admin@example.com`, it stops if that
login's password was changed. It goes through the server's API as `admin@example.com`, and assigns some of the sessions
to each of them, one to the resident along with `admin@example.com`, and some to none. Seeding again only adds the
artists and the collectives that aren't there, by their email, or by their name for those without one, so to seed an
artist or a collective again, delete them first. It only seeds the sessions while there are none, so to seed them again,
delete them all first. It doesn't change any setting, e.g. feature flags. With `SOUNDCLOUD_STAND_IN` (see "SoundCloud"
below), it also gives the sets their tracks, entering the stand-in's credentials, with Parking Radio's account,
`parkingdotradio`, if none are entered, fills the radio's rotation of sets, makes some of the sets ℗picks, which need a
track, and unlists one. With `YOUTUBE_STAND_IN` (see "YouTube" below), it connects the stand-in's channel, with a
made-up OAuth client, unless one is connected, so that the channel's videos are listed. With `CHAT_STAND_IN` (see "The
chat" below), it enters made-up Discord credentials, unless some are entered, so that Home shows the chat. With
`CALENDAR_STAND_IN` (see "Calendar feeds" below), it also adds a calendar feed of the stand-in's, with unavailabilities
during some of the upcoming sessions, and approves one of their conflicts, along with the sessions.

It logs in, and a few artists and collectives apply through the "Appliquer" form, with the token that the Turnstile test
keys from `.env.example` accept, which needs Cloudflare to be reachable. It refuses to seed when `MAIL_DOMAIN` is set,
since the server would then send emails.

### The chat

`CHAT_STAND_IN`, which `.env.example` sets, has the server use a stand-in for Discord, so that nothing reaches it: it
accepts any Discord credentials in the right format on the Configuration page, and gives them made-up names. Once some
are entered, which the seed does, Home and « En direct » show a page of the stand-in's, with the latest messages
written there, in place of WidgetBot. While `YOUTUBE_STAND_IN` is on too (see "YouTube" below), made-up messages keep
coming there, and in the chat of the live under way, every few seconds, so that « En direct » shows the relay copying
both ways, once it's connected. `STAND_IN_MESSAGES=false` in `.env` turns them off, as the integration and browser
tests do.

The stand-in keeps what the relay, once it's connected on « En direct », copies there from the chat of the stand-in's
lives:

```sh
curl http://localhost:3000/api/chat-stand-in/messages
```

A member writes in #chat, or a bot, e.g. WidgetBot, with `"bot":true`, which the relay copies to the chat of the live
under way within about 5 seconds:

```sh
curl http://localhost:3000/api/chat-stand-in/messages -H 'Content-Type: application/json' -d '{"author":"marc","text":"Salut"}'
```

**With this stand-in and the real YouTube channel,** i.e. without `YOUTUBE_STAND_IN`, what you write this way is copied
to the chat of the channel's real live, **in public, as the channel**, while the relay is connected. There are no
made-up messages then.

The integration and browser tests use it too. To check credentials with Discord itself, e.g. with a bot on a test server
of your own, remove it from `.env` (see "Discord" in [docs/deployment.md](docs/deployment.md#discord)), and enter them
on the Configuration page, in place of any made-up ones: until then, Home and « En direct » ask WidgetBot for a channel
that doesn't exist.

### SoundCloud

`SOUNDCLOUD_STAND_IN`, which `.env.example` sets, has the server use a stand-in for SoundCloud, so that nothing reaches
it: it accepts any credentials, finds an account at any name, knows the tracks of `server/src/radio/stand-in-tracks.ts`,
which it lists as any account's, Parking Radio's included, and makes up any other, of which only a preview plays when
its name ends with `-preview`. It gives no streams, so nothing plays: the player shows the set on air of the rotation
that the seed fills, but can't play it. The integration and browser tests use it too.
To read SoundCloud itself, remove it from `.env`, and enter a SoundCloud app's credentials, with Parking Radio's
account, on the Configuration page.
Trying the home page's picture takes real videos, and SoundCloud itself, which the radio is heard from whenever the
video isn't: once the seed has filled the rotation, remove the stand-in and enter credentials as above, then take Onde
Commune's sets out of the rotation, since their tracks and videos are made up. Nothing here serves it to a phone: to try
it there, e.g. with a local Vite config that extends `client/vite.config.ts` with `server.host` and `server.https`, the
page has to be on HTTPS, under a hostname such as the computer's `.local` name, since YouTube refuses to play for a page
at an IP address.

### Calendar feeds

`CALENDAR_STAND_IN`, which `.env.example` sets, has the server use a stand-in for calendars: the links of calendar feeds
on `calendar.stand-in.invalid` give the events they name, without being read, e.g.
`https://calendar.stand-in.invalid/demo.ics?event=2026-12-01T21:00/2026-12-02T11:00/Séjour&event=2026-12-05/2026-12-07/Fermé`,
an unavailability from 21:00 to 11:00 the next day, then whole days from the 5th to the 6th, in Québec time. Other links
are still read as usual. The integration tests use it.

### YouTube

`YOUTUBE_STAND_IN`, which `.env.example` sets, has the server use a stand-in for YouTube, so that nothing reaches its
API. Browsers still load the lives' videos from YouTube, which doesn't have the made-up ones. The stand-in lists the
videos of `server/src/video/stand-in-videos.ts` as the channel's, along with the lives that have started, of which only
the former have thumbnails, for sets' covers, and lives are simulated with:

```sh
curl -X POST http://localhost:3000/api/youtube-stand-in/scheduled  # schedules a live
curl -X POST http://localhost:3000/api/youtube-stand-in/live       # starts the soonest scheduled live, or a new one
curl -X DELETE http://localhost:3000/api/youtube-stand-in/live     # ends the live
```

A live created from a set's page is one of the scheduled ones. To start it rather than the soonest, give its video's id,
which also works once the server has restarted, though the stand-in only keeps its lives in memory. With a real YouTube
video's id, the site can play the live:

```sh
curl -X POST http://localhost:3000/api/youtube-stand-in/live -H 'Content-Type: application/json' -d '{"videoId":"…"}'
```

A viewer writes in the chat of the live under way, which the relay copies within about 10 seconds, and what's in that
chat, the relay's copies included:

```sh
curl http://localhost:3000/api/youtube-stand-in/chat -H 'Content-Type: application/json' -d '{"author":"Léa","text":"Allo"}'
curl http://localhost:3000/api/youtube-stand-in/chat
```

« En direct » shows that chat too, on a page of the stand-in's, in place of YouTube's. Made-up messages also come there
on their own (see "The chat" above).

**With this stand-in and the real Discord,** i.e. without `CHAT_STAND_IN`, what you write this way is posted in the real
channel entered on the Configuration page, while the relay is connected. That's how to try a test Discord server: check
that the channel is its own.

It also stands in for Google, for the channel's login: it accepts any OAuth client whose ID is in the right format, e.g.
`stand-in.apps.googleusercontent.com`, and connecting comes straight back, without Google's page, always as Parking
Radio's channel, `@parkingdotradio`. Entering a client with another ID once it's connected tries what happens when the
login doesn't work anymore.

### Turnstile

`TURNSTILE_STAND_IN=true` has the server check Turnstile tokens itself, without Cloudflare: it only accepts
`XXXX.DUMMY.TOKEN.XXXX`, the one Cloudflare's test site key gives. Only the browser tests set it (see `e2e/run.sh`). It
can't weaken a deployment: the server refuses to start with it unless `TURNSTILE_SECRET_KEY` is the test key of
`.env.example`, with which Cloudflare accepts any token.

### Several checkouts

To run several checkouts (e.g. git worktrees) side by side, give each one its own ports in its `.env`:

```sh
SERVER_PORT=3001
CLIENT_PORT=5174
POSTGRES_PORT=5433
DATABASE_URL=postgres://parking_radio:parking_radio@localhost:5433/parking_radio
```

If two checkouts' directories have the same name, also give one of them its own `COMPOSE_PROJECT_NAME`, so that it gets
its own database.

### Trying the MCP server with Claude

With `npm run dev` running, connect Claude Code to the dev server's MCP server (see
[docs/design/server/mcp.md](docs/design/server/mcp.md)):

```sh
claude mcp add --transport http parking-radio "http://localhost:${CLIENT_PORT:-5173}/mcp"
```

Then `/mcp` in Claude Code opens the page where you allow it, once logged in.

### Testing and building

```sh
npm run build
npm run test                # runs every workspace's test suite
npm run test:db             # the server's tests that need a database
npm run test:integration    # integration tests on the Docker image
npm run test:e2e            # browser tests, in Chromium and WebKit
```

The API's OpenAPI document (`server/openapi.json`) and the client's types (`client/src/api/schema.d.ts`) are generated and
checked in: `npm run generate:api` regenerates them, and CI checks that they're up to date.

`test:db` runs the server's tests that need a real database, e.g. the property-based tests of the rules of sessions
(`server/src/sessions/rules.db.test.ts`). Each test file creates a database of its own, and drops it afterwards, on the
Postgres server at `DATABASE_URL`, from the environment or `.env`, e.g. the local one that `npm run db:up` starts. The
property-based tests try random sequences of requests: when one fails, it prints the seed and the path that replay it,
e.g. `FC_SEED=... FC_PATH=... npm run test:db`, and `FC_NUM_RUNS` sets how many sequences they try.

Both `test:integration` and `test:e2e` build the Docker image from the tree, unless `PARKING_RADIO_IMAGE` names one to
use instead, and run it against a throwaway Postgres (see `integration-tests/stack.sh`), so they don't need
`npm run db:up`. The integration tests start from an empty database, while the browser tests seed theirs, as
`npm run seed` does. Both log in, and apply through the "Appliquer" form. The integration tests need Cloudflare to be
reachable, since the server checks their Turnstile tokens with it, while the browser tests use a stand-in (see
"Turnstile" above).

Stop the local database with `npm run db:down` when you're done.

### Browser tests

`npm run test:e2e` runs every browser test in Chromium and in WebKit, each on a desktop and a phone (`<engine>-desktop`,
`<engine>-mobile`), then the tests that start lives (`<engine>-lives`): see `e2e/playwright.config.ts`. Each engine has
a server and a database of its own. The tests that change data the engine's other projects read, or that only need to
run once per server, run in `<engine>-desktop` only (`oncePerServer`, see `e2e/tests/fixtures.ts`). Install Playwright's
browsers once, and again whenever Playwright is upgraded:

```sh
npx playwright install chromium webkit    # on Linux, with --with-deps
```

`E2E_ENGINES` picks the engines whose servers start, and `--project` picks among their projects:

```sh
E2E_ENGINES=webkit npm run test:e2e
E2E_ENGINES=webkit npm run test:e2e -- --project webkit-mobile
```

CI runs WebKit on macOS, since Playwright's WebKit on Linux is further from Safari (e.g. it formats times differently),
so a test can pass in WebKit on Linux and fail on macOS, or the other way around. Pushing the image on `main` doesn't
wait for WebKit's tests. GitHub's macOS runners have no Docker, so CI sets `E2E_STACK=native`: the tree's build runs
with Node instead of the image, against a throwaway Postgres 16 (see `integration-tests/stack.sh`). To try it on a Mac:

```sh
brew install postgresql@16
E2E_STACK=native E2E_ENGINES=webkit npm run test:e2e
```

### Assets

Static image assets (e.g. Synth Meetups poster images) are hosted in an S3 bucket provisioned by
`deployment/main/assets.tf` and served through CloudFront at `assets.<domain>` rather than from the app
itself. Manage them with:

```sh
tools/manage-assets list --environment <name>             # print every asset's public URL
tools/manage-assets add <file> [key] --environment <name> # upload a file and print its public URL
tools/manage-assets download <key> [--out <path>] --environment <name> # download an asset
tools/manage-assets remove <key> --environment <name>     # delete an asset (key as printed by list/add)
```

`--environment` names the deployment to act on, i.e. the Terraform workspace (e.g. `test`, `production`).

This requires the AWS CLI to be configured with credentials that can list/read/write the bucket and read
CloudFront distributions. This is a temporary solution until we have a proper CMS set up.

The client doesn't hardcode the asset domain: it builds URLs from a key using the domain injected in the
server's configuration by the deployment process. Adding an asset to a page only takes the key printed by
`manage-assets`, not a full URL. Set `ASSETS_DOMAIN` in your `.env` for `npm run dev` to resolve assets too.

### Docker

The `Dockerfile` builds the production image (client build + server, no dev tooling). It's not used for
day-to-day development, use `npm run dev` instead. To build the production environment, use:

```sh
docker build -t parking-radio .
npm run db:up   # if not already running
docker run --init --rm -p 3000:3000 --network "$(docker compose ps --format '{{.Networks}}' postgres)" \
  --env-file .env.example \
  -e DATABASE_URL="postgres://parking_radio:parking_radio@postgres:5432/parking_radio" \
  -e PRIVATE_BUCKET_DIRECTORY=/tmp/private-bucket \
  parking-radio
npm run db:down # when you're done
```

Note that `DATABASE_URL` is overridden because `.env.example` points at `localhost` (for running the server directly
on the host), but this container reaches Postgres over the Docker network of the checkout's Docker Compose project
instead, where it's addressable as `postgres`. The container's port 3000 is published on 3000 too, which a checkout's
own server may be using: publish it on another one, e.g. `-p 3005:3000`, if so. `PRIVATE_BUCKET_DIRECTORY`, the local
directory that stands in for the private S3 bucket, is overridden too: the server runs as a user who can't write to the
app's own directory, where `.env.example` puts it, but can write to `/tmp`.

Then `curl localhost:3000/healthz` should return `{"ok":true}`, and `http://localhost:3000` should serve
the built client.
