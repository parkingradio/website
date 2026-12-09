# Conditions d'utilisation

This page, at `/conditions`, is the site's terms of use. It has two parts. The one for every visitor says that using the
radio's video is accepting YouTube's terms, with a link to them, which YouTube's API policies ask of the site's own
terms of use (section III.A.1 of the
[YouTube API Services Developer Policies](https://developers.google.com/youtube/terms/developer-policies)), so the page
keeps saying so while the site uses YouTube's API. The other is for the artists and collectives who apply through
[Appliquer](appliquer.md), who accept it by sending the form (see [Applying](../server/applications.md#applying)): it
says, e.g., what Radio Parking, the non-profit behind Parking Radio, can do with the recordings of their performances.

Its text is the page's own, in `client/src/pages/conditions.tsx`, and is part of the design by reference.

It ends with the day its text last changed, « Dernière mise à jour », e.g. « 10 décembre 2026 ».

## How it looks

The page looks like [Confidentialité](confidentialite.md): a column of text, with a heading, under the
[navigation bar](architecture.md#navigation-bar), which doesn't depend on the configuration or on the server. Links to
other sites, e.g. YouTube's terms, open in a new tab, and contact@parking.radio is a link that writes to it. Every page
links to it from its [footer](architecture.md#footer), and so does [Appliquer](appliquer.md), from the checkbox that
accepts it.

## Endpoints

None.
