# Candidatures

At `/admin/candidatures`: the applications of artists and collectives for a set, for the team to go through (see
[Applications](../../server/applications.md)). Each application's status is shown as "nouvelle" (new), "retenue"
(accepted), "planifiée" (planned), "jouée" (done) or "refusée" (rejected) (see
[Status, in Applications](../../server/applications.md#status)). Wherever applications are listed, their rows
are colored by status (see [Status colors](layout.md#status-colors)), and "nouvelle" is in bold. What the artist would do
is picked from a list, and shown by its name, the same on the "Appliquer" form and on the admin pages, plus "autre" in a
few words.

The section lists the applications, each with when it was received ("reçue le"), the artist or the collective, followed
by "(collectif)" for a collective, their city and genres (see
[A collective's genres](artistes.md#a-collectives-genres)), the first few dates, the performance types and the status,
as a dropdown that changes it, without confirming, to those it can be given (see [Statuses](#statuses)), except for a
"planifiée" or "jouée" application, which its sets or sessions make so: its status then links to the page of the
session it comes from, that of the first set or session with that status in the application's "Sets" or "Sessions"
(see below), or for a set, its session. Screen readers name that link by the status and that session (see
[Names](sessions.md#names)), e.g. "planifiée : HAUTE RIVE TAKEOVER, sam. 14 nov. 2026".
Buttons above the list show only the applications with a status, or all of them ("toutes"), with how many there are of
each. It opens on "nouvelles", its default view (see [Searching lists](layout.md#searching-lists)). "nouvelles" and
"retenues" list the oldest received first, and the other statuses and "toutes" the most recently received first. When
the list shows a single status, an application changed to another leaves it as soon as that's saved. In "toutes", it
stays, with its new status. Only its own dropdown is locked while it's saved. When a status can't be changed, the list
says why under its row, naming the application, and the row keeps its status (see
[Errors of actions](layout.md#errors-of-actions)).

A field above the list searches the applications (see [Searching lists](layout.md#searching-lists)) by their artist or
collective, as [Artistes](artistes.md) searches them, their performance types, their questions or details, and the days
the artist would like to play, written out (e.g. "jeudi 10 décembre 2026"), so that "décembre" or "jeudi" finds the
applications with a day in December, or a Thursday, and "26 déc" those with December 26th. Clicking "Reçue le"
(`received`), "Artiste" (`artist`), "Ville" (`city`, by city, then country), "Dates" (`dates`, by the first day the
artist would like to play) or "Statut" (`status`: nouvelle, retenue, planifiée, jouée, then refusée) sorts the list by
that column, and clicking it again sorts it the other way around. The status buttons count the applications the search
finds.

Clicking an application opens it at `/admin/candidatures/<id>`, with the list's parameters in its address (see
[Going through a list](layout.md#going-through-a-list)). Under its title, it says when it was received (unless that's
the day it was created), who created it and when, or that it was sent through the form, and who last changed it and
when, if anyone did. From top to bottom, it then shows:

- "Statut": the five statuses, as buttons, the application's in black (see [Status colors](layout.md#status-colors)),
  where those it can be given change it (see [Statuses](#statuses)), and the others are greyed out, saying why (see
  [Controls that can't be used](layout.md#controls-that-cant-be-used)), e.g. « Une candidature est planifiée quand un de
  ses sets est planifié. ». Under them, which team member last changed what was decided, and when, unless its sets or
  sessions make it "planifiée" or "jouée", which no team member chose. Then, in a light frame, the notes the team left
  about the application for each other (see [Applications](../../server/applications.md)), as they were written, line
  breaks included, and who last changed them and when, with "modifier" next to that, which screen readers name "modifier
  les notes", or only "ajouter une note" when there are none. Either opens a field in their place, which then has the
  focus, with the cursor at the end of the notes, while the statuses can still be changed: it takes up to 2000
  characters, "enregistrer" saves them, or only closes the field when they're as they were, and "annuler" closes it. The
  focus then goes back to "modifier" or "ajouter une note", whichever is shown. When they can't be saved, the field
  stays as it is, and says why.
- "Artiste" or "Collectif": the artist's or the collective's photo and profile, as their page shows them (see
  [An artist's page](artistes.md#an-artists-page) and [A collective's page](artistes.md#a-collectives-page)), starting
  with their name, which links to their page. It leaves out who added them and who last changed them, and what their
  page shows under their profile, e.g. their applications.
- "Candidature": everything in the application, and a button that changes it in a form in its place, including the day
  it was received. Residents can't use it: it says « Les résidents ne peuvent modifier que le statut et les notes d'une
  candidature. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).
- "Sets", for an artist's application, or "Sessions", for a collective's: the sets or sessions that come from it (see
  [Applications, in Sessions](../../server/sessions.md#applications)), in the server's order. Each row shows the day
  ("Date"), which links to the set's or the session's page, and the status ("Statut"). A set also shows its session's
  title ("Session"), which links to the session's page, and its duration ("Durée"). A session shows its times ("Heure"),
  and its own title ("Nom"). Times are written in short (see [Times](sessions.md#times)), and durations as everywhere
  else (see [Dates, times and durations](../architecture.md#dates-times-and-durations)). When there are none, the
  section says so. They're changed on their own pages, but others can be added from here, or linked to the application
  (see [Adding or linking sets and sessions](#adding-or-linking-sets-and-sessions)).
- "Supprimer": deletes the application for good, after confirming, then shows the list as "← candidatures" does. The
  artist or the collective stays, and so do the sets or sessions that come from it. When there are some, the page says
  « Les sets associés restent. » or « Les sessions associées restent. ». Residents can't use « supprimer la
  candidature » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).

The field of the notes and the form of the application are never open at the same time: opening one closes the other,
losing what wasn't saved.

"nouvelle candidature" creates an application by hand, at `/admin/candidatures/nouvelle`, e.g. to bring in one that came
through the original Google Form. Residents can't use it, which says « Les résidents ne peuvent pas créer de
candidature. », wherever it is, and the page shows [Page introuvable](../not-found.md) for them (see
[Admin](layout.md)). It's a form with the artist or the collective, picked in a single field from those in the
"Artistes" section, where collectives say so, the day the application was received (today if it's left empty), sent as
its midnight in Québec time, then the application itself. An artist's page leads to it with that artist picked already
(`?artist=<id>`), and a collective's page with that collective (`?collective=<id>`). Either is ignored when it isn't a
known artist or collective. The page waits for the artists and the collectives, since its form can start from them, and
has nothing to pick without them (see [Forms](layout.md#forms)). The application form checks the application as the
server does (see [Applications](../../server/applications.md)), and says what's wrong as the admin forms do (see
[Forms](layout.md#forms)). In the form, "ajouter une date" and "ajouter une plage horaire" add an empty one at the end
of "Dates souhaitées" or "Plages horaires", which gets the focus. They can't be used while the last one has nothing in
it (see [Forms](layout.md#forms)), saying « Remplissez d'abord la dernière date. » or « Remplissez d'abord la dernière
plage horaire. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)). Each has a "×" that takes it
out, except the only date. An empty date is wrong next to others, but dates that are all empty are none, which is
missing, and an empty time slot is left out.

## Adding or linking sets and sessions

An artist's application's "Sets" has "créer un set", which opens a field that picks the session to add a set to:
"nouvelle session", then the planned sessions, past ones and those without a date included, first those on one of the
days the artist would like to play, by date, marked "date souhaitée", then the others, in the order of the default view
of [the list of sessions](sessions.md#the-list). Each one is named as sessions are among others (see
[Names](sessions.md#names)), with its times as that list's "Heure" shows them, and the field searches them as that list
does. "créer le set" then leads to the session's page, or to "nouvelle session", with the application (see
[From an application](sessions.md#from-an-application)): it can't be used until a session is picked, saying
« Choisissez d'abord une session. ». "annuler" closes the field. When the sessions can't be loaded, the field says so,
and only offers "nouvelle session". A collective's application's "Sessions" has "créer une session", which leads to
"nouvelle session" with the application.

Residents, who only change the sessions they're assigned to, and can't add sessions (see
[Assignees](../../server/sessions.md#assignees)), can't use "créer une session", which says « Les résidents ne peuvent
pas créer de session. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)), and the field of
"créer un set" only offers them their own planned sessions, without "nouvelle session". When they have none, it says
« Aucune session planifiée ne vous est attribuée. », and when the sessions can't be loaded, it says so, and offers
nothing.

"lier un set existant", in "Sets", and "lier une session existante", in "Sessions", open a field like "créer un set"'s
that picks a set the artist plays in, or a takeover of the collective, other than those already from the application,
and for a resident, only among their own sessions: they're offered as
[Moving it to another session, in Sets](sets.md#moving-it-to-another-session) offers sessions, a set by its own status,
named as in [Names](sessions.md#names), and searched by their performers and their session. "lier le set" makes the
application one of the set's, as its artist's, keeping those of its other performers, and "lier la session" makes it
the session's (see [Applications, in Sessions](../../server/sessions.md#applications)). A set that already comes from
another application of the artist's, or a session from another application, is taken from it, whose status can change
too (see [Status, in Applications](../../server/applications.md#status)), after confirming, which names the artist when
the set has several performers, e.g. « Le set de Aurore et Brume, HAUTE RIVE TAKEOVER, sam. 14 nov. 2026, est déjà lié
à une autre candidature de Aurore, reçue le 1 septembre 2026. Le lier plutôt à celle-ci ? ». Linking one closes the
field, and the page then shows the application as the server has it. When there's nothing to link, the field says so,
« Aucun set de cet artiste à lier. » or « Aucune session de ce collectif à lier. », and for a resident « Aucun set de
cet artiste à lier parmi vos sessions. » or « Aucune session de ce collectif à lier parmi vos sessions. ».

The fields of "créer un set", "lier un set existant" and "lier une session existante" get the focus as they open, and
give it back to the button that opened them as they close, with "annuler" or once a set or a session is linked.

None of these can be used while the application is rejected, saying « Une candidature refusée ne peut pas avoir de set
ou de session planifié ou joué. », and rejecting it closes their field.

## Statuses

The team only gives an application what it decides, "nouvelle", "retenue" or "refusée" (see
[Status, in Applications](../../server/applications.md#status)), and only when it's then the status it shows: nothing
while its sets or sessions make it "planifiée" or "jouée", and not "nouvelle" while it has sets or sessions, all of them
cancelled, which keep it "retenue".

## Going through the list

Above an application's title, "← candidatures" leads back to the list, and « ← précédente » and « suivante → » go
through it (see [Going through a list](layout.md#going-through-a-list)). When the list of applications, or the artists
or the collectives, can't be loaded, the page says so in place of « précédente » and « suivante ».

## Endpoints

- `GET /api/admin/applications`, for the list, and on an application's page, for « précédente » and « suivante », and
  `PUT /api/admin/applications/:id/decision`, to change a status from the list.
- `GET /api/admin/applications/:id`, `PATCH /api/admin/applications/:id`, `PUT /api/admin/applications/:id/decision`,
  `PUT /api/admin/applications/:id/notes` and `DELETE /api/admin/applications/:id`, for an application's page, and
  `GET /api/admin/applications/:id` again once a set or a session is linked to it.
- `GET /api/admin/sessions`, on an artist's application's page, to pick the session to add a set to, each time
  "créer un set" opens the field.
- `GET /api/admin/sessions?artist=<id>`, on an artist's application's page, or `GET /api/admin/sessions?takeover=<id>`,
  on a collective's, to pick the set or the session to link to it, each time "lier un set existant" or "lier une session
  existante" opens the field, then `PATCH /api/admin/sets/:id` or `PATCH /api/admin/sessions/:id` to link it.
- `POST /api/admin/applications`, for "nouvelle candidature".
- `GET /api/admin/artists` and `GET /api/admin/collectives`, for the names, cities and genres of artists and collectives
  in the list, to search the applications by them, also for « précédente » and « suivante » on an application's page,
  and to pick who a new application is for.
- `GET /api/admin/artists/:id` and `GET /api/admin/artists/:id/photo?width=1280`, for the artist on an application's
  page, or `GET /api/admin/collectives/:id`, `GET /api/admin/collectives/:id/photo?width=1280` and
  `GET /api/admin/artists?collective=<id>`, for the collective, its photo and its genres. The photo links to it as it
  was sent, as on their page.
