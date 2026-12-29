# Sessions

At `/admin/sessions`: the sessions at the studio and their sets: who played, when, and where their recordings are (see
[Sessions](../../server/sessions.md)). A session's status is shown as "planifiée" (planned), "jouée" (done) or "annulée"
(cancelled), and a set's as "planifié", "joué" or "annulé". The rows of sessions and sets are colored by status (see
[Status colors](layout.md#status-colors)). Whether a session is announced (see
[Announced](../../server/sessions.md#announced)) is shown as "annoncée" or "non annoncée". A session's type is shown
as "Guest mixes", "Live performance", "Takeover", "Synth meetup" or "Autre" (see
[Types and names](../../server/sessions.md#types-and-names)). A session's assignees (see
[Assignees](../../server/sessions.md#assignees)) are its "Responsables": their emails, in the order of the team's list,
separated by commas, each of which never breaks across lines, with "(vous)" next to the team member's own, as
[Équipe](equipe.md) shows it.

## Names

A session is called by its title, which the server gives: its own name, or else the one its type gives it (see
[Types and names](../../server/sessions.md#types-and-names)). Where it's named along with others, e.g. in an error, its
day follows, e.g. "HAUTE RIVE TAKEOVER, sam. 14 nov. 2026".

A set is called by its performers, e.g. "Set de Aurore, Brume et Écume", or "Set" once they're all deleted. Where it's
named outside its session's page, e.g. in an error, its session's title and day follow, e.g. "Set de Aurore, HAUTE RIVE
TAKEOVER, sam. 14 nov. 2026", but for its own page's title (see [A set's page, in Sets](sets.md#a-sets-page)): its
session's title, without its day, then its performers, after a colon that a no-break space before it keeps on the first
line, e.g. "HAUTE RIVE TAKEOVER : Aurore, Brume et Écume", or its session's title alone once they're all deleted. Within
a sentence, it's "le set de Aurore", or "le set" once its performers are all deleted.

## Times

Times and durations are shown and entered as everywhere on the site (see
[Dates, times and durations](../architecture.md#dates-times-and-durations)). A session whose date isn't known yet (see
[Times](../../server/sessions.md#times)) shows "date à déterminer" in place of its day, and its duration in place of its
times, e.g. "4 h 00 min". Sets have no times, only their order and their durations (see
[Sets' order](../../server/sessions.md#sets-order)): a set's duration is shown e.g. "1 h 30", or "à déterminer" when it
isn't known.

A session's times are written:

- in full, e.g. on its page: "samedi 14 novembre 2026, de 21 h à 23 h", or "samedi 14 novembre 2026, de 21 h à 1 h le
  lendemain" when it ends the next day, at any time, or else "du vendredi 13 novembre 2026 à 18 h au dimanche 15
  novembre 2026 à 2 h";
- in short, e.g. in lists, after its day: "21 h – 1 h", or "10 h – 0 h", when it ends the day it starts, or the next
  day at an earlier time than it starts, at 00:00 or at most 12 hours after it starts; or else with the day it ends,
  without its year, e.g. "15 h – dim. 15 nov., 11 h", "18 h – dim. 15 nov., 2 h", or "21 h – dim. 15 nov., 21 h" for a
  session of 24 hours.

The forms take a session's start and its end each as a day and a time of day, and turn them into what the server takes
(see [Times](../../server/sessions.md#times)):

- A session's start is refused when the clocks skip it, as they spring forward, and is the first of the two when they
  show it twice, as they fall back.
- Its end likewise is refused when the clocks skip it, and is the first of the two that's after the start when they
  show it twice. An end that isn't after the start is refused, « La fin doit être après le début. »: it's never moved
  to another day.
- A start, or an end, left as the form opened with it stands for what it stood for, e.g. the start of a session at the
  second 1 h 30 of the night clocks fall back, so that changing something else never moves it.

Durations are entered in hours and minutes, as two numbers.

## The list

The section lists the sessions, each with its day ("Date"), linking to its page, its times, in short ("Heure", see
[Times](#times)), its title ("Nom"), its type ("Type"), which for a takeover links to its collective, its sets'
performers ("Artistes"), set by set in their order, the sets separated by "·", each artist linking to their page, its
status ("Statut"), as a dropdown, "planifiée", "jouée" or "annulée", that changes it as soon as another status is picked,
first asking to confirm as its page's buttons do (see [A session's page](#a-sessions-page)), and whether it's announced
("Annonce"), as a dropdown, "non annoncée" or "annoncée", that announces it or un-announces it as soon as the other value
is picked, without confirming, except that un-announcing a session that has an event on RA first asks to confirm, saying
« L'événement sur RA ne sera pas modifié. » (see [Events on RA](../../server/sessions.md#events-on-ra)). When a change
isn't confirmed, its row keeps its value. A session without a date can't be announced: its « Annonce » dropdown can't
be used, and says « La session n'a pas de date. » (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)). While one of its sets has a live planned on
YouTube, a session can't be cancelled (see [Rules](../../server/sessions.md#rules)): "annulée" is greyed out in its
dropdown.
Buttons above the list show only the sessions with a status, or all of them ("toutes"), with how many there are of each.
It opens on "planifiées", its default view (see [Searching lists](layout.md#searching-lists)), by date, the earliest
first, past ones included, then those without a date, the first added first. With another status or "toutes", those
without a date come first, the most recently added first, then the others, the latest first. Another group of buttons,
"Annonce", shows only the sessions that are announced ("annoncées"), or those that aren't ("non annoncées"), or both
("toutes"), which it opens on, and which its address leaves out (`announced=true`, `announced=false`, or nothing). Next
to them, a dropdown, "Responsable", shows only the sessions assigned to one team member (see
[Assignees](../../server/sessions.md#assignees)), or those without an assignee ("sans responsable"), or all of them
("tous"), which it opens on, and which the address leaves out (`assignee=<id>`, `assignee=none`, or nothing). After
"tous", it offers the logged-in team member, even when they have no session, then the other assignees, by email, whatever
the other filters show, then "sans responsable".
A session whose status, or whether it's announced, no longer matches what the buttons show leaves the list as soon as
that's saved. With "toutes", it stays. Only the dropdown that changed is locked while it's saved. When a session's
status, or whether it's announced, can't be changed, the list says why under its row, naming the session (see
[Names](#names)), and the row keeps its value (see [Errors of actions](layout.md#errors-of-actions)). A resident can't
use the dropdowns of the sessions that aren't theirs (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)).

A field above the list searches the sessions (see [Searching lists](layout.md#searching-lists)) by their title, their
type, their takeover's collective, their sets' performers, and their day, written out (e.g. "samedi 14 novembre 2026",
which "14 nov" finds), or "date à déterminer". Clicking "Date" (`date`, by start, sessions without a date being later
than any other, then by when they were added), "Nom" (`name`, by title) or "Statut" (`status`: planifiée, jouée, then
annulée) sorts the list by that column, and clicking it again sorts it the other way around. The buttons of each group
count the sessions that the search and the other filters find.

## A session's page

Clicking a session opens it at `/admin/sessions/<id>`, with the list's parameters in its address (see
[Going through a list](layout.md#going-through-a-list)), titled as it's called (see [Names](#names)). Under the title, it
says who added it and when, and who last changed it and when, if anyone did. From top to bottom, it then shows:

- "Statut": the status, as buttons that change it, and which team member last changed it, and when. Cancelling a session
  first asks to confirm when it has sets that aren't cancelled or an event on RA: the confirmation names those sets,
  marking those that are "joué", and says that they'll be cancelled too (see [Status](../../server/sessions.md#status)),
  then says « L'événement sur RA ne sera pas modifié. » for an event on RA (see
  [Events on RA](../../server/sessions.md#events-on-ra)). Marking it "jouée" while it has "planifié" sets first asks to
  confirm too, naming them and saying that they'll be marked "joué". Un-cancelling it while it has sets first asks to
  confirm too, naming them and saying that they'll stay "annulé" (see [Status](../../server/sessions.md#status)).
  While one of its sets has a live planned on YouTube (see
  [Creating its live on YouTube, in Sets](sets.md#creating-its-live-on-youtube)), "annulée" can't be used, and names the
  first such set, e.g. « Supprimez d'abord le direct prévu sur YouTube pour le set de Aurore. » Under
  it, likewise, whether the session is announced, as "non annoncée" and "annoncée". Un-announcing a session that has an
  event on RA first asks to confirm too, saying « L'événement sur RA ne sera pas modifié. ».
  While the session has no date, "annoncée" can't be used, and says « La session n'a pas de date. » (see
  [Controls that can't be used](layout.md#controls-that-cant-be-used)).
  Then the notes the team left about the session for each other (see [Sessions](../../server/sessions.md#sessions)),
  e.g. the equipment it needs, shown and changed exactly as an application's are under its status (see
  [Candidatures](candidatures.md)), "modifier" or "ajouter une note" opening the field with the cursor at the end of
  the notes, while the status and the announcement can still be changed.
- "Session": the session's details, which "modifier" changes in a form in their place (see
  [The session form](#the-session-form)):
  - "Quand": when it is, in full (see [Times](#times)), e.g. "samedi 14 novembre 2026, de 21 h à 1 h le lendemain", or
    "date à déterminer".
  - "Durée": how long it lasts.
  - "Responsable", or "Responsables" for several: its assignees, or "-" while it has none, then, while the team member
    isn't one of them, "m'attribuer", which adds them to the assignees the session has when it's pressed, right away,
    without confirming. That only changes the session's assignees, and leaves its other fields as they are, even if they
    changed since the page loaded (see [Changes, in Conventions](../../server/README.md#conventions)). While it's saved,
    "m'attribuer" is greyed out (see [Controls that can't be used](layout.md#controls-that-cant-be-used)). Once it's
    saved, the assignees show, and get the focus. Others are picked, or removed, in the form.
  - "Type": its type.
  - "Takeover de", for a takeover: its collective, linking to it.
  - "Candidature", for a takeover: the application it comes from, linking to its page, and named by when it was
    received, e.g. "reçue le 1 septembre 2026". "-" when it has none.
  - "Nom": its title, faded out when it's the name its type gives it.
  - "Description": its description, with its line breaks, faded out when it's the one its type gives it. "-" when it has
    none.
  - "Flyer": its flyer, at its 1280-pixel size, linking to the flyer as it was sent, in a new tab, e.g. to download it
    and add it to the session's event on RA by hand, when the bookmarklet couldn't (see
    [Publier sur RA](publier-sur-ra.md)). When it has none, "Pas de flyer"
    is shown instead, so that the team notices.
  - "Événement RA": its event on RA, linking to it, named by its title and the day it starts on in Québec, as the
    session form names it (see [The session form](#the-session-form)), e.g. "GUEST MIXES, ven. 4 déc. 2026", or "-"
    when it has none. Until the events are read from RA (see [RA events](../../server/ra-events.md)), when they can't
    be, or when it isn't among them, e.g. another promoter's, it shows its address instead. When the session has a date
    and its event doesn't start on the day the session starts on, in Québec, it warns of it under it (see
    [Warnings](layout.md#warnings)): « ⚠ L'événement RA n'a pas lieu le jour de la session. ». While it has none,
    « Publier sur RA » follows the "-", and opens a panel under it that publishes the event (see
    [Creating its event on RA](#creating-its-event-on-ra)).
- "Sets": its sets, in their order (see [Sets' order](../../server/sessions.md#sets-order)). Each set is a row with:
  - A handle, by which it's dragged to another place among the session's sets (see [Reordering](layout.md#reordering)),
    even while the session is cancelled. It shows there as soon as it's dropped, while that's saved.
  - "→", a link to the set's page, where it's changed, moved to another session or deleted (see
    [A set's page, in Sets](sets.md#a-sets-page)), which screen readers name after the set, e.g. "ouvrir : Set de
    Aurore", with the tooltip « Ouvrir le set » (see [Tooltips](layout.md#tooltips)). It's as big as the handle, so that
    it's as easy to hit, and right after it, so that it shows on a phone without scrolling the sets sideways (see
    [Tables](layout.md#tables)).
  - "Durée": its duration.
  - "Artistes": its performers, each linking to their page, or "-" once they've all been deleted.
  - "Prestation": its performance types.
  - "Genres": its genres.
  - "Liens": "SoundCloud" and "YouTube", each linking to the recording, then a link to the page of each application
    the set comes from, in the order of the performers: "Candidature" when it comes from one, which screen readers
    name by when it was received, e.g. "Candidature reçue le 1 septembre 2026", or else "Candidature de Aurore" for
    each, on a line of its own, which screen readers name "Candidature de Aurore, reçue le 1 septembre 2026".
  - "Statut": its status, as a dropdown that changes it as soon as another status is picked, without confirming.
    "annulé" is greyed out for a set with a live planned on YouTube, as in [the list of sets](sets.md#the-list).

  Changing a set's status or adding one can change the session's status (see
  [Status](../../server/sessions.md#status)).

  When a status can't be changed, or a set's new place can't be saved, the section says why above the sets, naming the
  set. A set whose status couldn't be changed keeps it, and one whose place couldn't be saved goes back to where it was.
  "ajouter un set" opens the form of a new set.

  While the session is cancelled, "ajouter un set" can't be used, and says « La session est annulée : on ne peut pas lui
  ajouter de set. ». Its sets' statuses are written out rather than dropdowns, and, when it has sets, the section says
  why above them: « La session est annulée : on ne peut pas rétablir ses sets. » (see
  [Controls that can't be used](layout.md#controls-that-cant-be-used)).

  When the sets' durations add up to more than the session's, cancelled sets included and unknown durations counting
  for nothing (see [Sets' order](../../server/sessions.md#sets-order)), the section warns of it above the sets (see
  [Warnings](layout.md#warnings)), e.g. « ⚠ Les sets durent 4 h 58, plus que la session (1 h). ». The warning doesn't
  prevent anything, since a session and its sets are changed one at a time.
- "Supprimer": deletes the session, its flyer and its sets for good, after confirming, then shows the list as
  "← sessions" does. Its sets' artists, and its takeover's collective, stay, which the page says of those it has. When
  the session has an event on RA, the confirmation first says « L'événement sur RA ne sera pas modifié. » (see
  [Events on RA](../../server/sessions.md#events-on-ra)). While one of its sets has a live planned on YouTube, it can't
  be used, saying the same as "annulée".

A resident only changes the sessions they're assigned to (see [Assignees](../../server/sessions.md#assignees)). On
another session's page, they can't use what changes it, its status's and its announcement's buttons, "modifier" or
"ajouter une note" of its notes, its "modifier", « Publier sur RA », its sets' handles and statuses, and "ajouter un
set", which say « Les résidents ne peuvent modifier que les sessions qui leur sont attribuées. » (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)). Whatever the session, they can't use
"m'attribuer", which says « Les résidents ne peuvent pas changer les responsables d'une session. », nor « supprimer la
session », « Les résidents ne peuvent pas supprimer une session. ».

Only one form is open at a time on a session's page, the field of its notes, the session's, the panel of its event on
RA (see [Creating its event on RA](#creating-its-event-on-ra)), or a new set's: opening one closes the other, losing
what wasn't saved.

The page's address's `?application` (see [From an application](#from-an-application)) stays in it until the team member
opens a form or closes one, the one it opened included, whether it's saved or cancelled. It's then removed from the
address, in place, so that reloading the page, or coming back to it, doesn't open it again.

## Going through the list

Above a session's title, "← sessions" leads back to the list, and « ← précédente » and « suivante → » go through it
(see [Going through a list](layout.md#going-through-a-list)). When the list of sessions can't be loaded, the page says so
in place of « précédente » and « suivante ».

## Creating its event on RA

While a session has no event on Resident Advisor, « Publier sur RA », after its "Événement RA", opens a panel under it,
to create the event on RA with the bookmarklet (see [Publier sur RA](publier-sur-ra.md)). Since the server only
publishes the events of sessions to come, or going on (see
[Which sessions can be published](../../server/ra-publication.md#which-sessions-can-be-published)), it can't be used
while the session has no date, saying « La session n'a pas de date. », is cancelled, saying « La session est annulée. »,
is "jouée", saying « La session a été jouée. », or is over, once its end has passed, saying « La session est terminée. »
(see [Controls that can't be used](layout.md#controls-that-cant-be-used)). The panel has:

- A sentence that says that « Ouvrir RA » opens RA's form, where the bookmarklet, named as Intégrations names it (see
  [Publier sur RA, in Intégrations](integrations.md#publier-sur-ra)), shows the event, then creates it and saves it in
  the session, and to make sure to be logged in to the right RA account **before** clicking « Ouvrir RA », since
  logging in to RA loses the token, with "avant" in bold. Another says that when the bookmarklet doesn't work, the event
  can be created on RA by hand (linking to RA's form, `https://ra.co/pro/event/create`) from the session's page, then
  picked in its "Événement RA" with "modifier" (see [The session form](#the-session-form)).
- « Ouvrir RA », which gets the focus as the panel opens, since « Publier sur RA » is then gone. It gets a token for the
  session from the server, then opens RA's form with it, for the bookmarklet that creates the event. Since browsers only
  let pages open a tab right when they're clicked, it opens the tab first, then sends it to RA's form once the token is
  there. Until then, the button is greyed out. When the token can't be had, e.g. when the session can no longer be
  published, it closes the tab, and the panel says why, « La publication sur RA n'a pas pu être préparée : … ». When the
  browser doesn't open the tab, it says « RA n'a pas pu s'ouvrir dans un nouvel onglet. », and when the team member
  closed it in the meantime, nothing. It can't be used for the same reasons as « Publier sur RA », e.g. once the session
  is marked "jouée" while the panel is open.
- "annuler", which closes the panel, and gives the focus back to « Publier sur RA ».

Outside production, a warning in red follows the buttons: « Attention : l'événement sera vraiment créé sur RA, à partir
d'une session de TEST. », with the environment's stamp (see [Environment](../architecture.md#environment)).

Once the session has its event on RA, its "Événement RA" only names it and links to it: "modifier" still changes it.

## The session form

"nouvelle session" adds a session, as planned, with its sets (see [A new session's sets](#a-new-sessions-sets)), at
`/admin/sessions/nouvelle`, then goes to its page. Residents can't use it, which says « Les résidents ne peuvent pas
créer de session. », wherever it is, and the page shows [Page introuvable](../not-found.md) for them (see
[Admin](layout.md)). A new session starts without a type, which has to be picked. A
collective's page leads to it as its takeover, with "Takeover" and the collective picked (`?takeover=<id>`), and its
application, as when the collective is picked (see [Applications](#applications)), unless it isn't one of the collectives
loaded, e.g. when they can't be loaded, in which case nothing is picked. Since it then starts from the collectives and
the applications, it waits for them (see [Forms](layout.md#forms)). From top to bottom, the form has:

- "Quand": the start and the end, each a "date" and an "heure", in Québec time (see [Times](#times)), side by side
  where there's room, with « à » between them and no visible label (screen readers name them "Début" and "Fin"), then
  right under them the programmation's time slots (see below), then how long the
  session lasts, e.g. « Dure 4 h. », once they're valid. The end's date keeps its distance in days from the start's:
  when the start's date changes to another day, the end's moves by as many days, from the last day the start had, even
  if its date was cleared, or only partly typed, in between. When the start's date changes while the end has none, the
  end takes it. Changing the end's date only changes that distance. Or, with "date à déterminer" checked, only
  "Durée". Checking it fills the duration in from the times, when they're valid. Once the start has both its date and
  its time, whichever is entered last, and the clocks show that time, an empty end time is filled in, with its date, as
  long after the start as the duration the form has, if it has one: the one "Durée" had, e.g. after un-checking "date à
  déterminer", or else the session's as the form opened. The form doesn't check that the session's sets still add up
  to no more than the session once it's shorter: the session's page then warns of it (see
  [A session's page](#a-sessions-page)). The time slots, under the start and the end, or under "Durée", are the ones
  artists pick from on Appliquer (see [Appliquer](../appliquer.md)), e.g. "13 h – 17 h", offered as small buttons with
  no visible label (screen readers name them « Plages horaires »): picking one fills in the start's and the end's times
  with its own, and the end's date becomes the start's. The fields can still be changed, e.g. for 19 h – 23 h. A slot
  shows as picked while the start's and the end's times are its own and the end's date is the start's. With "date à
  déterminer" checked, picking a slot sets "Durée" to its length instead, and none shows as picked.
  While the session is announced, checking "date à déterminer" shows an error
  right away, which screen readers announce, « Une session annoncée a une date : retirez d'abord son annonce. », and the
  form can't be sent until it's un-checked.
- "Responsables": the session's assignees (see [Assignees](../../server/sessions.md#assignees)), one per line, each
  with an × that removes them, or "Aucun responsable", then "Ajouter un responsable", a search field over the team
  members who have accepted their invite and aren't among them. A new session starts with the team member as its only
  assignee. An assignee who isn't one of them anymore, e.g. revoked while the page was open, is taken away, as the
  server has already done, which isn't a change. When the team isn't loaded yet, or can't be, which the form says, the
  search field can't be used (see [Controls that can't be used](layout.md#controls-that-cant-be-used)). Residents can't
  use the field: its ×s and its search field are greyed out, and say « Les résidents ne peuvent pas changer les
  responsables d'une session. ».
- "Type": "Guest mixes", "Live performance", "Takeover", "Synth meetup" or "Autre", one of which is picked, as radio
  buttons, in this order.
- "Collectif", only for a takeover, which has to have one: the collective whose takeover the session is, picked from the
  collectives of [Artistes](artistes.md). Picking another type and then "Takeover" again, while the form is open, finds
  the collective that was picked; the server is only sent one for a takeover.
- "Candidature", only for a takeover, like "Collectif": the application the session comes from, picked from its
  collective's applications, or "Aucune candidature" (see [Applications](#applications)). Like the collective, it's
  kept while another type is picked, and comes back when "Takeover" is picked again. Saving the session as another type
  removes it.
- "Nom": the session's own name, as free text, which an "Autre" needs, and which replaces the name the other types
  give (see [Types and names](../../server/sessions.md#types-and-names)). For those types, that name shows in the
  empty field ("NOM DU COLLECTIF TAKEOVER" until a takeover's collective is picked). For "Autre", or before a type is
  picked, the field shows an example, "p. ex. LISTENING PARTY". The name is sent as it's typed, its case included.
- "Description": the session's own description, as plain text on several lines, which replaces the one its type
  gives (see [Descriptions](../../server/sessions.md#descriptions)). For the types that give one, that description shows
  in the empty field, and, while the field doesn't hold it, "reprendre le texte par défaut" fills the field with it, so
  that a few words of it can be changed, which makes it the session's own.
- "Flyer": the session's flyer, like an artist's photo (see [An artist's page](artistes.md#an-artists-page)): an ×
  removes it once the session is saved, and a flyer that's chosen replaces it, either of them whatever the role. It's
  checked as soon as it's chosen, as the server checks it (see
  [Accepted images](../../server/images.md#accepted-images)). A session's page saves it after the session's fields, like
  an artist's photo, saying « La session a été enregistrée, mais pas le flyer : … » when only the flyer can't be saved,
  or « Le flyer n'a pas pu être enregistré : … » when nothing else was changed.
- "Événement RA": one of Parking Radio's events, past ones included, read from RA (see
  [RA events](../../server/ra-events.md)), or any other event, e.g. another promoter's, given by its link, or
  "Aucun événement RA", which leaves it out. The field lists none first, then the upcoming ones, the soonest first, then
  the past ones, the most recent first, each shown by its title and the day it starts on in Québec, e.g.
  "GUEST MIXES, sam. 14 nov. 2026", with its number on RA, e.g. "n° 6683745". It searches them by their title and their
  day, written out (e.g. "samedi 14 novembre 2026", which "14 nov" finds), as the lists are searched (see
  [Searching lists](layout.md#searching-lists)), and, when only digits are typed, by their number too, or part of it,
  exactly (e.g. "2026" finds the events of 2026, and those whose number has "2026" in it), since Parking Radio's numbers
  are close to each other. A link to an event's page on RA, as a session's `raEvent` takes it (see
  [Links](../../server/sessions.md#links)), with or without its `https://`, finds the event it leads to among those
  read, or else is offered as itself, reduced to `https://ra.co/events/<id>`, while a number alone is only searched. An
  event that isn't among them isn't listed once picked, even the session's own: only the field shows it, as its link.
  Once an event is picked, the form links to its page on RA, showing its address. The form doesn't wait for RA: until
  the events are read, or when they can't be, only none and links can be picked, and the form says when they couldn't be
  read, and to paste the event's link, which the server doesn't check against RA.

When the collectives can't be loaded, the form says so: the session's collective stays, but another one can't be picked.

### A new session's sets

After its fields, a new session's form has its sets, which are only sent with it. They're added in a set's form, as on
a session's page (see [A set's form](#a-sets-form)), except that:

- Their rows show what a session's set rows show (see [A session's page](#a-sessions-page)), but for "Statut" and the
  link to the set's page, with "modifier", which opens the set's form under them, and "×", which takes the set out of
  the list, without confirming. They're in the order they're added in, which dragging them changes. Their links open
  in a new tab. Once the session's times are valid, the list says when the sets add up to more than the session, with
  the same warning as a session's page.
- While the session's times aren't valid, its duration isn't known: a new set then lasts an hour by default. A new
  set's form keeps the duration it opened with, even once the session's times change.
- A takeover's collective, whose artists its sets' forms list first, is the one the session's form has picked: an open
  set's form follows it as the collective or the type changes.
- "ajouter la session" can't be used while a set's form is open, saying « Ajoutez d'abord le set, ou annulez-le. »,
  or « Enregistrez d'abord le set, ou annulez-le. » for a listed set's, and the sets can't be changed while it's sent.

## A set's form

A new set's form opens under the sets of a session's page ("ajouter le set"), and a set's own on its page
("enregistrer", see [A set's page, in Sets](sets.md#a-sets-page)). "annuler" closes it. From top to bottom, the form
has:

- "Artistes": the performers, in order, at least one, which can be reordered and removed like a collective's artists
  (see [Adding a collective](artistes.md#adding-a-collective)), each picked from the artists of
  [Artistes](artistes.md) other than the set's performers. On each one's line, their "Candidature": the application of
  theirs the set comes from, if any (see [Applications](#applications)). In a takeover's set, its collective's
  artists come first, in the collective's order (see [Members](../../server/collectives.md#members)), each marked with
  the collective's name, then the others, e.g. for a guest (see
  [Types and names](../../server/sessions.md#types-and-names)). While a name is typed, the collective's artists it finds
  still come first. Performers can't be created by typing a name: they're added in Artistes first.
- "Durée": how long the set lasts, in hours and minutes (see [Times](../../server/sessions.md#times)), or empty while it
  isn't known. It doesn't check that the sets still add up to no more than the session: the session's page warns of it
  (see [A session's page](#a-sessions-page)), and so does the set's page once it's saved. A new set, which goes after
  the session's other sets, lasts an hour by default, or what's left of the session after its sets, cancelled ones
  included, if that's less. When the session's sets fill it, "Durée" starts empty.
- "Prestation": what the performers do, picked from the same list as the application form's (see
  [Candidatures](candidatures.md)), and "Autre", in a few words. Each time the set's applications change, e.g. one being
  picked as its artist is added, or by hand, or taken away with its artist (see [Applications](#applications)),
  "Prestation" becomes theirs, or empty once it has none: every performance type any of them has, and the first "autre"
  among them that isn't empty, in the order of their artists, if any, replacing what it had, even what was picked by
  hand. It stays as it is when the performers are only reordered. Opening a set's form leaves it as it is.
- "Genres": the set's genres, in order, e.g. "house, techno", or "-", and "modifier", which unfolds the tags to click,
  like an artist's (see [Adding an artist](artistes.md#adding-an-artist)), and gives them the focus. Screen readers
  name it "modifier les genres". Once unfolded, the field stays so, without "modifier", until the form closes. Each time
  the performers change, an artist being added, taken out or moved, the set's genres become its performers': their
  first genres, in the order of [a collective's genres](artistes.md#a-collectives-genres), up to 3, or none when they
  have none, replacing those the set had, even genres picked by hand. Genres that differ from the performers' (see
  [Sets](../../server/sessions.md#sets)) are picked once the performers are. Opening a set's form leaves them as they are.
- "SoundCloud" and "YouTube": the set's track and its video (see [Links](../../server/sessions.md#links) and below).
  Each one the set doesn't have as the form opens, e.g. a new set's, is folded into a button, "+ SoundCloud" or
  "+ YouTube", on a single line in place of the fields. Screen readers name them "ajouter une piste SoundCloud" and
  "ajouter une vidéo YouTube". Clicking one shows its field in its place, its list open, and gives it the focus. Once
  shown, the field stays so, even emptied, until the form closes.
- "décalage (s)", small, on the right of "YouTube", whenever it's shown: where the set's track starts in its video, in
  seconds, e.g. "4,5", or "-4,5" when the video starts after the track (see [Links](../../server/sessions.md#links)),
  with up to 3 decimals, after a comma or a point. Empty is 0, which has them in sync, and a new set's starts empty.
  Screen readers name it "Décalage de la vidéo, en secondes", and its tooltip says what it is (see
  [Tooltips](layout.md#tooltips)). While "YouTube" has no video, it can't be used, saying « Choisissez d'abord une
  vidéo. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)): picking "Aucune vidéo YouTube"
  empties it, since a set without a video has 0. The video's link is under both. While the set has a live created on
  YouTube that isn't its video yet (see [Creating its live on YouTube, in Sets](sets.md#creating-its-live-on-youtube)),
  what's under "YouTube", or under its button while it's folded, says « Un direct est prévu sur YouTube : pour choisir
  une vidéo, supprimez-le d'abord. », or « … pour choisir une autre vidéo que la sienne, … » once the set isn't
  "planifié".
- "Tracklist": the set's tracks (see [Sets](../../server/sessions.md#sets)), in a text box, one per line, which the
  field says, so that a tracklist can be pasted. Blank lines are dropped. What's pasted is never cut: a track that's too
  long, or too many tracks, is an error, e.g. « La piste 12 dépasse 300 caractères. », where 12 is the track's place.

"SoundCloud" picks the set's track among Parking Radio's tracks (see
[Parking Radio's tracks](../../server/radio.md#parking-radios-tracks)), and "YouTube" its video among the channel's
videos (see [The channel's videos](../../server/video.md#the-channels-videos)), or takes its link, e.g. another
account's track's or an unlisted video's, or "Aucune piste SoundCloud" or "Aucune vidéo YouTube". Each field lists none
first, then those read, the most recent first. A link that isn't among them, e.g. another account's track's or a renamed
track's old link, isn't listed once picked, even the set's own: only the field shows it, as its link. Each one
read is shown by its title and the day it's dated by in Québec, e.g. "CECH | parking.radio | 2026.12.10, jeu. 10 déc.
2026", and searched by them, its day written out, as the lists are searched (see [Searching
lists](layout.md#searching-lists)). One that's another set's is greyed out, marked with that set's name (see
[Names](#names)), followed by "(annulé)" when that set is cancelled, and can't be picked, since a track or a video
belongs to at most one set (see [Rules](../../server/sessions.md#rules)). A link to a track on soundcloud.com, or to a
video on YouTube, as a set takes them, with or without its `https://`, but not a video's id alone, finds the one it
leads to among those read, or else is offered as itself, and is sent as the server reduces it. Leaving the field with a
link to another set's says so, naming it, e.g. « Cette piste est celle d'un autre set (Set de Aurore, HAUTE RIVE
TAKEOVER, sam. 14 nov. 2026). », and leaving "SoundCloud" with a private link says « Ce lien est privé : seules les
pistes publiques sont acceptées. ». Once a track or a video is picked, the form links to it, showing its address. The
fields don't wait for the lists: until they're read, or when they can't be, e.g. until the credentials they're read with
are entered, or the YouTube channel is connected, only none and links can be picked, and the field says when they
couldn't be read. "YouTube" then says to paste the video's link, which the server doesn't check against YouTube, but
"SoundCloud" doesn't: the server reads a set's new track from SoundCloud.

When the artists can't be loaded, the form says so: the set's performers stay, but others can't be picked, and changing
them leaves the set's genres as they are, since their genres aren't known. On a takeover's page, or its sets' pages, its
collective is loaded along with them, and "Artistes" can't be used until it's loaded too, since it lists the
collective's artists first (see [Forms](layout.md#forms)): when it can't be, the form says so, and lists the artists as
in other sets.

## Applications

A set or a session can come from applications (see [Applications](../../server/sessions.md#applications)): a set from
one per performer at most, and a session from one. A set's form picks, for each performer, the application of theirs it
comes from, in their own "Candidature": a compact dropdown, about as tall as the text, on their line in "Artistes", on
its right, or under their name when both don't fit, e.g. on a phone. It has no label to see, but screen readers name it
after them, e.g. "Candidature de Aurore". A takeover's form picks the one it comes from in "Candidature". Each offers
"Aucune candidature" first, then the performer's applications, or the takeover's collective's, newest first, by when
they were received, each named by when it was received, e.g. "Reçue le 1 septembre 2026", then its status and the first
few days the artist would like to play, written as [Candidatures](candidatures.md) lists them, e.g. "retenue ·
14 nov. 2026, 21 nov. 2026". In a performer's dropdown, they're named in short, e.g. "aucune candidature" or "reçue le
11 nov. 2026". A rejected application is listed too, as "refusée", but greyed out, and can't be picked, unless the set
or the session is cancelled, since one that's planned or done can't have one, and a new one is planned (see
[Applications, in Sessions](../../server/sessions.md#applications)).

A performer who has no application has no "Candidature": their line only has their name. In a
takeover's form, when there's nothing to pick, the field says why: "Choisissez d'abord le collectif." when none is
picked yet, or else "Aucune candidature de ce collectif.". When the server refuses a set's applications anyway, e.g. one
deleted since the form opened, the form shows its message, as it does for its other fields (see
[Forms](layout.md#forms)).

Those are the only options: a performer's own application is among them only while it's theirs, and the session's
while it's its collective's, e.g. not once its artist is taken out of the set, which takes their application with them.

When an artist is added to a set's performers, their "Candidature" starts as their application, in a planned set's form,
a new one's included, when they have exactly one that's new or accepted (see
[Status, in Applications](../../server/applications.md#status)), and as none otherwise: in a done or cancelled set's
form, none is picked, since that would make the application done, or accepted. A planned application isn't picked,
since it's already a planned set's or session's, but it can be picked by hand. Taking a performer out takes their
application from the set, and the other performers' stay as they are. When the takeover's collective is picked, the
form looks at its application:

- One that's still its collective's stays.
- In a planned session's form, a new one's included, one that isn't its collective's anymore, or none, becomes its
  application when the collective has exactly one that's new or accepted, or else none, as for a set's performer.
- In a done or cancelled session's form, one that isn't its collective's anymore is taken away, and none is picked.

Reordering the performers changes nothing, and neither does opening the form of a set or a session that's already there,
since it can be meant to have no application. So the form's applications are always its performers', one each at most,
or its collective's, as the server needs (see [Applications, in Sessions](../../server/sessions.md#applications)). A
session saved as another type than a takeover has none, since it has no collective (see
[The session form](#the-session-form)).

The applications are loaded each time a form opens, along with the artists or the collectives. "Collectif" can't be
used until the applications are loaded too, since it picks the application (see [Forms](layout.md#forms)). When they
can't be loaded, the form says so above it, and only "Aucune candidature" and the set's or the session's own
applications, named by when they were received, can be picked: each performer's own, in their "Candidature", and
nothing is picked for a performer who's added. Changing a set's applications then leaves its "Prestation" as it is,
since their performance types aren't known. The form then can't tell whose a session's application is: changing the
collective leaves it as it is, and the server's check is the one that counts (see [Forms](layout.md#forms)).

## From an application

An application's page leads to a session's page, or to "nouvelle session", with the application, `?application=<id>`
(see [Candidatures](candidatures.md)), whose forms then start from it:

- On a session's page, unless the session is cancelled, or, for a resident, isn't theirs, a new set's form opens, filled
  in from the application: its artist as the only performer, with the application as their "Candidature", and the
  genres and the "Prestation" that a set takes from its performer and its application (see
  [A set's form](#a-sets-form)). The page scrolls to the form, whose heading gets the focus.
- On "nouvelle session", an artist's application lists a set, filled in the same way, whose duration isn't known yet. A
  collective's application makes the session its collective's takeover, in place of `?takeover`, with the application
  picked. Above the form, the application's days and time slots are shown as its page shows them, with a link to it,
  which opens in a new tab: they don't fill in the session's times.

An application that doesn't exist, or a collective's on a session's page, is ignored, like a `?takeover` that isn't a
known collective. The application and its artist are looked for among those loaded for the form (see
[Endpoints](#endpoints)), which it waits for, since it starts from them (see [Forms](layout.md#forms)): when they can't be
loaded, the page says so, and opens a new set's form, or "nouvelle session", as it would without the application.

## Errors

The forms check sessions and sets as the server does, and say what's wrong as the admin forms do (see
[Forms](layout.md#forms)), but leave the rules that involve other sessions or sets, e.g. sessions that overlap (see
[Rules](../../server/sessions.md#rules)), to the server, except that a set's track and video can't be another set's,
which their lists say (see [A set's form](#a-sets-form)). When the server names what's in the way, the message names it
(see [Names](#names)) and links to its session's page, unless that's the page it's on: a set of the session whose page
this is is named as on its page, without a link, and the session itself isn't named. Changing a status, or whether the
session is announced, shows these the same way.

An error about one of a new session's sets names it, e.g. « Le set de Aurore n'a pas pu être ajouté : … », and another of
its sets in the way is named without a link.

## Endpoints

- `GET /api/admin/sessions`, for the list, and on a session's page, for « précédente » and « suivante », and
  `PUT /api/admin/sessions/:id/status` and `PUT /api/admin/sessions/:id/announced`, to change a session's status, and to
  announce it or un-announce it, from the list.
- `GET /api/admin/sessions/:id`, `PATCH /api/admin/sessions/:id`, `PUT /api/admin/sessions/:id/flyer`,
  `DELETE /api/admin/sessions/:id/flyer`, `PUT /api/admin/sessions/:id/status`, `PUT /api/admin/sessions/:id/announced`,
  `PUT /api/admin/sessions/:id/notes` and `DELETE /api/admin/sessions/:id`, for a session's page.
- `GET /api/admin/sessions/:id/flyer?width=1280`, for its flyer, on its page and in its form, which links to
  `GET /api/admin/sessions/:id/flyer`, the flyer as it was sent (see
  [Getting an image](../../server/images.md#getting-an-image)).
- `POST /api/admin/sessions/:id/ra-publication`, for « Ouvrir RA », in the panel that publishes its event on RA.
- `POST /api/admin/sessions`, for "nouvelle session".
- `POST /api/admin/sessions/:id/sets`, `PUT /api/admin/sets/:id/status` and `PUT /api/admin/sets/:id/position`, for its
  sets.
- `GET /api/admin/sessions/:id`, then `PATCH /api/admin/sessions/:id`, for "m'attribuer", with the session's assignees
  and the team member's id, which the admin pages have (see [Admin](layout.md)).
- `GET /api/admin/team-members`, in the session form, to pick its assignees, each time it opens.
- `GET /api/admin/collectives`, in the session form, to pick a takeover's collective and list its artists first in a new
  session's sets, and `GET /api/admin/artists`, in a set's form, to pick the performers and take their genres, each
  time the form opens.
- `GET /api/admin/collectives/:id`, in a set's form on a takeover's page, to list its collective's artists first, each
  time the form opens.
- `GET /api/admin/applications`, in both forms, to pick the application they come from, each time the form opens, and
  on "nouvelle session", along with `GET /api/admin/artists`, to find the application of `?application`, and its
  artist.
- `GET /api/admin/radio/soundcloud-tracks` and `GET /api/admin/video/youtube-videos`, in a set's form, to pick its track
  and its video, each time the form opens.
- `GET /api/admin/ra-events`, from the year 2000 on, to get every event (see
  [Time ranges](../../server/ra-events.md#time-ranges)), in the session form, to pick the event on RA, each time it
  opens, and on a session's page, to name its event on RA, while it has one.
