# À propos

This page, at `/a-propos`, says what Parking Radio is, in a few sentences. Its text is the page's own, in
`client/src/pages/a-propos.tsx`, and is part of the design by reference.

The page looks like [Confidentialité](confidentialite.md): a column of text, with a heading, under the
[navigation bar](architecture.md#navigation-bar). It doesn't depend on the configuration or on the server. Only
[Home](home.md#à-propos-and-appliquer) links to it, at its bottom, so nothing does while the `nouvel-accueil` feature
flag is off (see [Home (legacy)](home-legacy.md)), though its address works.

## Endpoints

None.
