# Page introuvable

Any URL that isn't one of the site's pages shows a "page introuvable" page under the navigation bar, with a link back to
the main page. Under `/admin`, it only shows once logged in, with the admin menu, for unknown paths and for the pages
the team member's role isn't for (see [Admin](admin/layout.md)), and its link, « retour au calendrier → », leads to
`/admin` instead. The server answers these URLs with the app and a 200 status anyway (see
[Serving the client](../server/README.md#serving-the-client)).

## Endpoints

None.
