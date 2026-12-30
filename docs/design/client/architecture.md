# Architecture

The site is a single-page application: changing to another page does not require reloading the whole app. Another page
opens at its top, except when going back or forward in the browser's history, or when the page says otherwise (see
[From an application](admin/sessions.md#from-an-application)).

The site declares French as its language. Pages' paths are in French, like everything visitors and the team read, except
[À propos](a-propos.md#languages)'s text, which is in English too, while their query parameters, and the values in them,
are in English, [like the API's](../server/README.md#conventions).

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
which opens in a new tab, or "→" to a page of the site. The arrow never wraps onto a line of its own, and is drawn as
text, like the words before it, never as an emoji. These have none:

- The navigation bar's and the footer's entries, except the navigation bar's « merch ↗ », which leads to another site
  (see [Navigation bar](#navigation-bar)).
- Links that are a name, a title or an address, rather than an action, e.g. an artist's name.
- Links within a sentence, and the admin pages' links that look like buttons, e.g. « nouvelle session ».

The rule isn't about arrows that are part of a name, e.g. « Parking Radio → RA », that are in a range of times, or that
move through something or back, e.g. « suivante → », a month's or a week's arrows, or "← sessions".

## Fades where there's more

On the public pages, a row that scrolls sideways on its own, and « Aujourd'hui », which scrolls up and down (see
[Home](home.md#aujourdhui)), fade out to white at each edge past which there's more. A fade goes away once that end is
reached, and nothing fades when everything fits. The fades leave the frame, the scrollbar and the focus outline as they
are, and clicks go through them. What gets the keyboard's focus stops clear of them, as far as there's room. Browsers
that can't draw them cut what scrolls sharply instead.

## Navigation bar

All pages share a common navigation bar at the top, from which all pages can be reached, except
[Confidentialité](confidentialite.md), which every page links to from its footer (see [Footer](#footer)), and, from the
[legacy version](navigation-bar-legacy.md) of the bar, [À propos](a-propos.md). It stays at the top of the screen as the
page scrolls, like the [player](player.md)'s bar at the bottom, except on very short screens, like a phone held
sideways, where it scrolls away to leave the page room. The navigation bar and the player's bar stay over the page:
nothing a page shows, like the suggestions under a field, is drawn over them, except what covers the whole screen on
purpose, like the Synth Meetups lightbox, or the navigation bar's own menu on narrow screens. What a page scrolls to
stops clear of the bars that stay on screen, as far as there's room. While the radio's picture floats, or the video of a
set from Archives, it's drawn over whatever the pages show, but clear of both bars, and under what covers the whole
screen on purpose (see [The floating picture](home.md#the-floating-picture)).

On narrow screens, like phones, most tablets held upright and narrow windows, the navigation links are behind a menu
button, which opens them in a menu of their own. When the window is widened until it's no longer a narrow screen, that
menu closes, since the links are then in the bar.

Outside production, the navigation bar also has the environment's stamp (see [Environment](#environment)).

The merch link isn't a page within the app: it's a direct external link to Parking Radio's Bigcartel store
(`https://parkingdotradio.bigcartel.com/products`), which opens in a new tab, and handles the merch catalog, checkout,
and payment entirely on its own.

The public pages' navigation bar doesn't link to the admin pages, even for a logged-in team member (see
[Admin](admin/layout.md)).

The navigation bar is the one below while the `nouveau-menu` feature flag is on (see [Features](../server/features.md)),
and [Navigation bar (legacy)](navigation-bar-legacy.md) while it's off. Until the app knows whether the flag is on, the
bar is empty, as high as it is otherwise, so that the page doesn't move when it shows (see
[Feature flags](#feature-flags)).

The bar is a single row: the spinning P on the left, which leads to the main page, and the links, centred on the bar, in
lowercase bold Helvetica, in this order: « parking.radio » (the main page), « programmation », « archives », « synth
meetups », « appliquer », « contribuer », « à propos » and « merch ↗ ». The current page's link is white on black. The
environment's stamp is at the P's lower right corner.

On narrow screens, the P gives way to « parking.radio » in text, followed by the environment's stamp, and the links move
behind a « menu » button on the right of the bar, which opens them full screen: white on black, one under the other,
centred, in large uppercase Helvetica, but for « parking.radio », which keeps its case, each with its number, « 01 » to
« 08 », in small grey type before it, which screen readers skip. The current page's name, but not its number, is black
on white. While the menu is open, the bar's row stays over it, « parking.radio » in white and its button reading
« fermer » in black on white, with the stamp as it is, and stays whole at the top of the screen, even where the bar
otherwise scrolls away. The same button
closes it, as do following a link, and Escape, which works wherever the keyboard's focus is, and moves it to the button.
The menu covers everything else, the player's bar and the floating picture included, and while it's open, neither the
keyboard nor screen readers reach what it covers. When what's in it is taller than the screen, it scrolls on its own,
from its top each time it's opened, under the bar's row. Scrolling in it, by touch or with the wheel, doesn't scroll the
page behind it. Pages can add to it, above its links, e.g. the admin pages their menu (see [Admin](admin/layout.md)).

## Footer

Every page ends with a footer, under its content and above the [player](player.md)'s bar: a single discreet link, on its
right, to the privacy policy, « confidentialité » (see [Confidentialité](confidentialite.md)), shown as the current page
there. It scrolls with the page, rather than staying on screen like the bars, and pages that fill the screen, like
[Archives (legacy)](archives-legacy.md), leave it room under them. The admin pages have it too.

## Configuration

The app reads [`GET /api/config`](../server/README.md#get-apiconfig) once, when it loads. Until it has it, what depends
on it waits: assets and the chat don't show, pages that depend on a feature flag show nothing that depends on it, and
pages don't say which environment they're in.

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
capitals, e.g. "TEST" for `test`. The navigation bar shows it as a red stamp next to the logo, with a red line along the
bar's bottom, which its menu can cover on narrow screens. The tab's title, otherwise "parking.radio", starts with it
too, e.g. "[TEST] parking.radio". When the configuration can't be read, pages don't say, as in production.

### Assets

Static image assets, e.g. the Synth Meetups posters, are served from `assets.<domain>`, and addressed by their key, with
the domain in the configuration (see "Assets" in the [README](../../../README.md#assets)).

## Endpoints

- `GET /api/config`, for every page.
