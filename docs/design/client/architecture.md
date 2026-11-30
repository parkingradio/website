# Architecture

The site is a single-page application: changing to another page does not require reloading the whole app. Another page
opens at its top, except when going back or forward in the browser's history, or when the page says otherwise (see
[From an application](admin/sessions.md#from-an-application)).

The site declares French as its language. Times of day are shown and entered in the 24-hour format, e.g. "21 h 30",
whatever the browser or its settings: a time field takes the hour and the minute, typed, and has no time while either is
empty. Pages' paths are in French, like everything visitors and admins read, while their query parameters, and the
values in them, are in English, [like the API's](../server/README.md#conventions).

## Navigation bar

All pages share a common navigation bar at the top, from which all pages can be reached. It stays at the top of the
screen as the page scrolls, like the [player](player.md)'s bar at the bottom, except on very short screens, like a phone
held sideways, where it scrolls away to leave the page room. The navigation bar and the player's bar stay over the page:
nothing a page shows, like the suggestions under a field, is drawn over them, except what covers the whole screen on
purpose, like the Synth Meetups lightbox. While the radio's picture floats, it's drawn over whatever the pages show, but
clear of both bars, and under what covers the whole screen on purpose (see
[The floating picture](home.md#the-floating-picture)). On narrow screens like phones, the navigation links move into a
drawer that slides in from the left, opened by a menu button to the left of the logo.

The navigation bar also has the player's "en ondes" button (see [Navigation bar
button](player.md#navigation-bar-button)), and outside production, the environment's stamp (see
[Environment](#environment)).

The "merch" entry isn't a page within the app: it's a direct external link to Parking Radio's Bigcartel store
(`https://parkingdotradio.bigcartel.com`), which handles the merch catalog, checkout, and payment entirely on its own.

The admin pages aren't linked from the navigation bar (see [Admin](admin/layout.md)).

## Configuration

The app reads [`GET /api/config`](../server/README.md#get-apiconfig) once, when it loads. Until it has it, what depends
on it waits: assets don't show, pages that depend on a feature flag show nothing that depends on it, and pages don't
say which environment they're in.

### Feature flags

A page that depends on a feature flag (see [Features](../server/features.md)) shows nothing that differs between its two
versions until it knows whether the flag is on, rather than switching from one version to the other in front of the
visitor: it can only show what both versions share, e.g. that it's loading. When it can't know, it behaves as if the flag
were off. Since the flags are read when the app loads, visitors get a change as soon as they load a page
of the site, and a page they already have open stays as it was until they load it again.

### Environment

Outside production, every page says which environment it's in (see
[`GET /api/config`](../server/README.md#get-apiconfig)), so that an admin with several tabs open doesn't change
production's data thinking it's another environment's: "DEV" for `development`, and otherwise the environment's name in
capitals, e.g. "TEST" for `test`. The navigation bar shows it as a red stamp at the logo's corner, with a red line along
the bar's bottom. The tab's title, otherwise "parking.radio", starts with it too, e.g. "[TEST] parking.radio". When the
configuration can't be read, pages don't say, as in production.

### Assets

Static image assets, e.g. the Synth Meetups posters, are served from `assets.<domain>`, and addressed by their key, with
the domain in the configuration (see "Assets" in the [README](../../../README.md#assets)).

## Endpoints

- `GET /api/config`, for every page.
