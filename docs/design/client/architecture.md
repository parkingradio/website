# Architecture

The site is a single-page application: changing to another page does not require reloading the whole app. Another page
opens at its top, except when going back or forward in the browser's history, or when the page says otherwise (see
[From an application](admin/sessions.md#from-an-application)).

The site declares French as its language. Pages' paths are in French, like everything visitors and the team read, while
their query parameters, and the values in them, are in English, [like the API's](../server/README.md#conventions).

## Dates, times and durations

Dates and times are in Québec time, whatever the browser's time zone, since that's where Parking Radio is (see
[Times, in Conventions](../server/README.md#conventions)), and read the same whatever the browser or its settings.

- **Times of day** are in the 24-hour format, e.g. "21 h 30", or "21 h" on the hour, the hour without a leading zero,
  e.g. "0 h 05". A time field takes the hour and the minute, typed, e.g. "21 h 00", and has no time while either is
  empty.
- **Durations** are in hours and minutes, e.g. "45 min" or "1 h 30", even those longer than a day, e.g. "56 h", except
  the player's position in a set (see [The bar, in Player](player.md#the-bar)). One shown next to times of day, without
  words saying which is which, always ends in "min", e.g. "56 min", "1 h 05 min" or "2 h 00 min", so that it can't be
  read as a time.

A time or a duration never breaks across lines, and the "–" or "→" of a range stays with what comes before it, e.g.
"15 h →" in "15 h → mar. 24". How the pages write ranges of times, and times with their days, e.g. "21 h – 1 h",
"dès 18 h" or "18 h – dim. 15 nov., 2 h", is up to them (see e.g. [Times, in Sessions](admin/sessions.md#times)).

## Links

A link that reads as an action, e.g. "voir sur RA ↗", ends with an arrow that says where it leads: "↗" to another site,
which opens in a new tab, or "→" to a page of the site. The arrow never wraps onto a line of its own. These have none:

- The navigation bar's and the footer's entries, "merch" included.
- Links that are a name, a title or an address, rather than an action, e.g. an artist's name.
- Links within a sentence, and the admin pages' links that look like buttons, e.g. « nouvelle session ».

The rule isn't about arrows that are part of a name, e.g. « Parking Radio → RA », that are in a range of times, or that
move through something or back, e.g. « suivante → », a month's arrows or "← sessions".

## Navigation bar

All pages share a common navigation bar at the top, from which all pages can be reached, except
[Confidentialité](confidentialite.md), which every page links to from its footer (see [Footer](#footer)). It stays at
the top of the screen as the page scrolls, like the [player](player.md)'s bar at the bottom, except on very short
screens, like a phone held sideways, where it scrolls away to leave the page room. The navigation bar and the player's
bar stay over the page: nothing a page shows, like the suggestions under a field, is drawn over them, except what covers
the whole screen on purpose, like the Synth Meetups lightbox. What a page scrolls to stops clear of the bars that stay on
screen, as far as there's room. While the radio's picture floats, it's drawn over whatever the pages show, but clear of
both bars, and under what covers the whole screen on purpose (see
[The floating picture](home.md#the-floating-picture)).

On narrow screens, like phones, most tablets held upright and narrow windows, the navigation links move into a drawer
that slides in from the left, opened by a menu button to the left of the logo. The same button closes it, as do
following a link, clicking or tapping outside the drawer, and Escape, which works wherever the keyboard's focus is, and
moves it to the button. When what's in the drawer is taller than the screen, it scrolls on its own, from its top each
time it's opened, under the button, which stays in place. Scrolling in the drawer, by touch or with the wheel, doesn't
scroll the page behind it.

Outside production, the navigation bar also has the environment's stamp (see [Environment](#environment)).

The "merch" entry isn't a page within the app: it's a direct external link to Parking Radio's Bigcartel store
(`https://parkingdotradio.bigcartel.com`), which handles the merch catalog, checkout, and payment entirely on its own.

The public pages' navigation bar doesn't link to the admin pages, even for a logged-in team member (see
[Admin](admin/layout.md)).

## Footer

Every page ends with a footer, under its content and above the [player](player.md)'s bar: a single discreet link, on its
right, to the privacy policy, « confidentialité » (see [Confidentialité](confidentialite.md)), shown as the current page
there. It scrolls with the page, rather than staying on screen like the bars, and pages that fill the screen, like
[Archives (legacy)](archives-legacy.md), leave it room under them. The admin pages have it too.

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
[`GET /api/config`](../server/README.md#get-apiconfig)), so that a team member with several tabs open doesn't change
production's data thinking it's another environment's: "DEV" for `development`, and otherwise the environment's name in
capitals, e.g. "TEST" for `test`. The navigation bar shows it as a red stamp at the logo's corner, with a red line along
the bar's bottom. The tab's title, otherwise "parking.radio", starts with it too, e.g. "[TEST] parking.radio". When the
configuration can't be read, pages don't say, as in production.

### Assets

Static image assets, e.g. the Synth Meetups posters, are served from `assets.<domain>`, and addressed by their key, with
the domain in the configuration (see "Assets" in the [README](../../../README.md#assets)).

## Endpoints

- `GET /api/config`, for every page.
