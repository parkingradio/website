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
plus `site` for serving the client, `/healthz` and `/api/config`. What the areas share is in `core`, `api` and `db`.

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

To log in to the admin pages at http://localhost:5173/admin, create an admin once the server has started (it creates the
database's tables when it starts). This prints a link where you choose your password:

```sh
npm run create-admin -w server -- you@example.com
```

Running it again for an existing admin gives a link that resets their password. Logging in, like applying through the
"Appliquer" form, takes a Cloudflare Turnstile token, which the browser gets from Cloudflare, and the server checks with
it: both need Cloudflare to be reachable, and use the Turnstile test keys from `.env.example`, which let everyone through.

### Seed data

With `npm run dev` running, fill the dev database with artists, their photos and their applications, collectives of some
of them, with their applications, and sessions and their sets, of every kind the admin pages and the public pages have to
show (see `e2e/seed-data.ts`):

```sh
npm run seed
```

It goes through the server's API, as an admin of its own, `seed@example.com`, whom it creates with `create-admin`, and
who is then listed among the admins. You still log in as your own admin. Seeding again only adds the artists and the
collectives that aren't there, by their email, or by their name for those without one, so to seed an artist or a
collective again, delete them first. It only seeds the sessions while there are none, so to seed them again, delete them
all first. It doesn't change any setting, e.g. feature flags. With `SOUNDCLOUD_STAND_IN` (see "SoundCloud" below), it
also gives the sets their tracks, entering the stand-in's credentials if none are entered, and fills the radio's
rotation of sets. With `CALENDAR_STAND_IN` (see "Calendar feeds" below), it also adds a calendar feed of the stand-in's,
with unavailabilities during some of the upcoming sessions, and approves one of their conflicts, along with the
sessions.

It logs in, and a few artists and collectives apply through the "Appliquer" form, with the token that the Turnstile test
keys from `.env.example` accept, which needs Cloudflare to be reachable. It refuses to seed when `MAIL_DOMAIN` is set,
since the server would then send emails.

### The chat

`CHAT_STAND_IN`, which `.env.example` sets, has the server use a stand-in for Discord, so that nothing reaches it: it
accepts any Discord credentials in the right format on the Configuration page, and gives them made-up names. The
integration and browser tests use it too. To check credentials with Discord itself, e.g. with a bot on a test server of
your own, remove it from `.env` (see "Discord" in [docs/deployment.md](docs/deployment.md#discord)).

### SoundCloud

`SOUNDCLOUD_STAND_IN`, which `.env.example` sets, has the server use a stand-in for SoundCloud, so that nothing reaches
it: it accepts any credentials, knows the tracks of `server/src/radio/stand-in-tracks.ts`, and makes up any other, of
which only a preview plays when its name ends with `-preview`. It gives no streams, so nothing plays: the player shows
the set on air of the rotation that the seed fills, but can't play it. The integration and browser tests use it too.
To read SoundCloud itself, remove it from `.env`, and enter a SoundCloud app's credentials on the Configuration page.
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
are still read as usual. The integration tests use it. It must never be set in a deployment.

### YouTube

`YOUTUBE_STAND_IN`, which `.env.example` sets, has the server use a stand-in for YouTube, so that nothing reaches it: it
accepts any credentials in the right format on the Configuration page, and lives are simulated with:

```sh
curl -X POST http://localhost:3000/api/youtube-stand-in/scheduled  # schedules a live
curl -X POST http://localhost:3000/api/youtube-stand-in/live       # starts the soonest scheduled live, or a new one
curl -X DELETE http://localhost:3000/api/youtube-stand-in/live     # ends the live
```

It must never be set in a deployment, where anyone could then start a live.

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

Then `/mcp` in Claude Code opens the page where you allow it, once logged in as an admin.

### Testing and building

```sh
npm run build
npm run test                # runs every workspace's test suite
npm run test:db             # the server's tests that need a database
npm run test:integration    # integration tests on the Docker image
npm run test:e2e            # browser tests on the Docker image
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
`npm run db:up`. The integration tests start a server on an empty database, while the browser tests start one for each
browser engine, on a database of its own, which they seed, as `npm run seed` does, and run against (see "Browser tests"
below). Both log in, and apply through the "Appliquer" form, with Turnstile tokens that the server checks with
Cloudflare, so they need Cloudflare to be reachable.

Stop the local database with `npm run db:down` when you're done.

### Browser tests

`npm run test:e2e` runs every browser test in two browser engines, Chromium and WebKit, each on a desktop and on a
phone: the projects `chromium-desktop`, `chromium-mobile` (a Pixel 7), `webkit-desktop` and `webkit-mobile` (an iPhone),
then each engine's `<engine>-lives`, the tests that start lives on the stand-in for YouTube (see
`e2e/playwright.config.ts`). Each engine's projects run against a server of their own, on a database of its own, seeded
the same way. The tests that only need to run once per server, e.g. those that check the seed, or those that change the
radio's rotation, which the engine's other projects read meanwhile, run in `<engine>-desktop`. WebKit's server runs with
`NODE_ENV=test` rather than the image's `production`, so that its session cookie isn't `Secure`, which WebKit drops over
the server's `http://127.0.0.1` on some systems, e.g. GitHub's macOS runners. Install Playwright's browsers once, and
again whenever Playwright is upgraded:

```sh
npx playwright install chromium webkit    # on Linux, with --with-deps for the libraries they need
```

`E2E_ENGINES` picks the engines, of which only the servers are started, and Playwright's `--project` picks among their
projects, e.g.:

```sh
E2E_ENGINES=webkit npm run test:e2e                                        # every test, in WebKit only
E2E_ENGINES=webkit npm run test:e2e -- --project webkit-mobile             # on the iPhone only
E2E_ENGINES=webkit npm run test:e2e -- --project webkit-lives --no-deps   # the lives' tests alone
```

Playwright's WebKit is Safari's engine, not Safari: it catches what WebKit does, but not everything Safari on macOS or
iOS does. Its build for Linux is further from Safari than its build for macOS: e.g. it formats times with other `Intl`
data, and focuses a radio button that's clicked, which Safari doesn't. So CI runs WebKit on macOS, and a test can pass
in WebKit on Linux and fail on macOS, or the other way around.

GitHub's macOS runners have no Docker, so there, `E2E_STACK=native` has the servers run without it: the tree's build,
rather than the image, with the image's configuration, against a throwaway Postgres 16, from `PATH`, or else Homebrew's
`postgresql@16` (see `integration-tests/stack.sh`). It works on any Mac, e.g. to try what CI does:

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
