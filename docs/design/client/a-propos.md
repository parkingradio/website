# À propos

This page, at `/a-propos`, says what Parking Radio is, in a few sentences, in French or in English. Its texts are the
page's own, in `client/src/pages/a-propos.tsx`, and are part of the design by reference.

The page looks like [Confidentialité](confidentialite.md): a column of text, with a heading, « À propos », or "About" in
English, under the [navigation bar](architecture.md#navigation-bar). It doesn't depend on the configuration or on the
server. The navigation bar links to it, and so does [Home](home.md#à-propos-and-appliquer), at its bottom, but not their
legacy versions (see [Navigation bar (legacy)](navigation-bar-legacy.md) and [Home (legacy)](home-legacy.md)): while the
`nouveau-menu` and `nouvel-accueil` feature flags are both off, nothing does, though its address works.

## Languages

At the right end of the heading's line, or under the heading when there's no room for both, a small "fr" and "en" switch
between the two languages. They're links, which screen readers name « français » and "English", the current one shown
white on black, like the navigation bar's current link.

The page is in French, whatever the browser's language, unless its address has `lang=en`. Switching adds a step to the
browser's history. Only this page's own text changes: the navigation bar, the footer and the player stay in French. The
English text is declared as such, e.g. for screen readers to read it in English.

## Endpoints

None.
