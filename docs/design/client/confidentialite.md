# Confidentialité

This page, at `/confidentialite`, is the site's privacy policy. Since Radio Parking, the non-profit behind Parking
Radio, has no other policy about personal information, it's also where it publishes who's responsible for it, how long
it's kept, and how requests and complaints are handled.

Its text is the page's own, in `client/src/pages/confidentialite.tsx`, and is part of the design by reference, like the
lists that the server documents name in the server's code (see [Design](../README.md)): it describes the site as it is,
so a change that makes it untrue updates it, and its last update, in the same change.

It ends with the day its text last changed, « Dernière mise à jour », e.g. « 10 décembre 2026 ».

## How it looks

The page is a column of text, with a heading, like [Synth Meetups](synth-meetups.md)' text, under the
[navigation bar](architecture.md#navigation-bar). It doesn't depend on the configuration or on the server. Links to
other sites, e.g. the other services' policies, open in a new tab, and contact@parking.radio is a link that writes to
it. Every page links to it from its [footer](architecture.md#footer), and so does [Appliquer](appliquer.md), before the
form is sent.

## Endpoints

None.
