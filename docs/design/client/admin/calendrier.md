# Calendrier

At `/admin/calendrier`: the studio's sessions and unavailabilities, its available time, and what needs settling (see
[Calendar](../../server/calendar.md)). Days and times are in Québec time (see
[Dates, times and durations](../architecture.md#dates-times-and-durations)). From top to bottom, the page has
"À régler", the toolbar, then a legend, with the links to the team member's calendars (see [Subscribing](#subscribing)),
the month and the chosen day, or the list (see [The list](#the-list)).

"Today" is the day it is in Québec, by the browser's clock.

## What's shown

Sessions, the team member's own sessions, unavailabilities, available time, conflicts, sessions outside protected time
and sessions that aren't announced each have their own look, which the legend gives:

- Sessions have their title. Sessions that are done or cancelled take the [status colors](layout.md#status-colors), with
  "jouée" or "annulée" written. Past planned sessions keep their color, so that one that wasn't marked "jouée" stands
  out.
- The team member's own sessions, those they're assigned to (see [Assignees](../../server/sessions.md#assignees)), are
  "ma session", with a « ★ » in their colors, in the top right corner of their block in the month, without taking room
  from their words, and before their kind elsewhere, « ★ session ». Screen readers read "ma session" as their kind, in
  place of the « ★ » and "session", in the month too. Other team members' sessions don't say whose they are in the
  month: the chosen day and the list do.
- Unavailabilities are darker than sessions, so that they're told apart by more than their hue. An unavailability is
  named by its title, then the name of its feed, its calendar, e.g. « Airbnb », « Séjours », or by its calendar's name
  alone, as it's written, when it has no title, e.g. « Calendrier de l'équipe ». Its title is cut short in the month,
  after two lines.
- Available time says "disponible" or "dispo …" (see [Availability](#availability)).
- Sessions that aren't announced (see [Announced](../../server/sessions.md#announced)), whatever their status, past ones
  too, have a dashed border, in their text's color, and "non annoncée", which the chosen day and the list write, and
  screen readers read in the month. Other sessions and things have no border, except as marks on phones (see
  [On phones](#on-phones)).
- Conflicts have a red frame, around the whole block, its « ★ » included, which doesn't hide an unannounced session's
  dashed border, and "conflit".
  Approved conflicts don't: only "À régler" and the chosen day say them (see [À régler](#à-régler) and
  [The chosen day](#the-chosen-day)).
- Sessions outside protected time (see [À régler](#à-régler)) are striped in the month, on each day they take, with a
  conflict's red frame too when they have "conflit", and so is their kind's tag in the chosen day and the list.

In the legend, "session", "mes sessions", "indisponible", "disponible", "conflit", "hors plage protégée" and "non
annoncée" each have a tooltip that says what it is (see [Tooltips](layout.md#tooltips)):

- "session": « Toutes les sessions qui ont une date. »
- "mes sessions": « Session dont vous êtes responsable. »
- "indisponible": « Période où le studio n'est pas disponible pour des sessions. »
- "disponible": « Plage protégée pour les sessions, sans session ni indisponibilité. »
- "conflit": « Une session et une indisponibilité qui se chevauchent, sauf si le conflit a été approuvé. »
- "hors plage protégée": « Session à venir dont une partie n'est ni dans une plage protégée, ni pendant une
  indisponibilité. »
- "non annoncée": « Session qui n'est pas annoncée : seule l'équipe la voit. »

On narrow screens like phones, the month shows them as marks instead (see [On phones](#on-phones)), and the legend is
folded behind "légende", with a chevron like "À régler"'s, which unfolds its entries, with their tooltips and links,
when it's tapped, and folds them again. It's folded whenever the page opens.

Unavailabilities can't be changed on the site, only in their calendars, which their names give.

A thing's times are written in three ways:

- **Its part of a day**, in the month: "toute la journée", "21 h – 23 h", "dès 18 h", or "jusqu'à 1 h" on a day it
  takes from its start.
- **In full**, on a day, e.g. the chosen day: "21 h – 23 h", "18 h – dim. 15 nov., 2 h", or "ven. 13 nov., 21 h – 1 h"
  on a day after the one it starts on.
- **In brief**, on a day, in the list and in "À régler", where they're as short as they can be: "21 h – 23 h", or "21 h
  – 1 h" when its times alone say when it ends (see below); its start, then the last day it takes, when that's a later
  one, e.g. "15 h → mar. 24"; and on a day it takes from its start, "→ 11 h" when it ends on that day, "journée" when it
  takes all of it, or else the last day it takes, e.g. "→ jeu. 3". A later day has its weekday and its number, which are
  another day's only four weeks or more after, and its month too, then, e.g. "→ sam. 2 janv.".

Something that takes whole days, from 00:00 to 00:00, is written as such, whether it's whole-day or not: "toute la
journée", or in full "du ven. 13 nov. au dim. 15 nov.". Otherwise, something that starts at 00:00 is written from the
start of its day: "jusqu'à 11 h", or in full "jusqu'au dim. 29 nov., 11 h" when it ends on a later day, or "du sam. 28
nov. jusqu'au lun. 30 nov., 11 h" on a day after the one it starts on, and in brief "→ 11 h" or "→ dim. 29". Something
that ends the next day when its times alone say so, by the rule of a session's times in short (see [Times, in
Sessions](sessions.md#times)), is written "21 h – 1 h", then "jusqu'à 1 h" on the next day. Anything else that ends the
next day is written like what ends on a later day, e.g. "dès 15 h" from 15 h to 11 h the next day.

## The address

- `month=YYYY-MM`: the month shown, among those the server takes. Without it, or with a value the page doesn't know, it's
  the chosen day's month, or else today's.
- `day=YYYY-MM-DD`: the chosen day. A day that isn't in the month's grid, or isn't a day, is ignored.
- `issues=open`: "À régler" is open.
- `view=list`: the list is shown, in place of the month and the chosen day. Without it, or with a value the page doesn't
  know, the month is. `month` and `day` stay while the list is shown, so that the month is as it was when it's shown
  again.

Changing the view or the month adds a step to the browser's history, and changing the month unchooses the day, unless it
chooses one too, e.g. with "aujourd'hui", or once a session that starts outside the month's grid is added (see [A new
session](#a-new-session)). Choosing a day in the month, or opening or closing "À régler", doesn't add one, but showing a
day from the list does. So going back from a session's page finds the page as it was, with the form for a new session
closed (see [A new session](#a-new-session)), and going back from a day shown from the list finds the list as it was.

## À régler

One box under the title, about what needs settling (see [The calendar](../../server/calendar.md#the-calendar)): the
conflicts that aren't approved (see [Approving conflicts](../../server/calendar.md#approving-conflicts)), the sessions
outside protected time, the sessions without an assignee and the sessions without a date. Its first row has "À régler",
with a chevron at the end of its line, then, on a line of their own under it, for each kind there are some of, how many
in a tag, e.g. "2 conflits", in red, "1 hors plage protégée", "1 sans responsable" and "1 sans date", then, when some
conflicts are approved, how many, in a grey tag, e.g. "1 approuvé". When they don't fit on that line, on narrow screens
like phones, it wraps between them, never inside one. The row is a button that opens the box and closes it. It's closed
by default.

While there's nothing to settle, the row says "rien" in place of the tags of what needs settling, but only once both the
calendar and the conflicts have been read (see [Loading and errors](#loading-and-errors)), and keeps the grey tag of the
approved conflicts. A row without any tag does nothing: it's greyed out, without its chevron, and screen readers
announce it as unavailable.

Under that row, the box warns (see [Warnings](layout.md#warnings)) about each feed whose last read failed, naming it,
saying why, and that what it affects can be missing or out of date, and linking to Configuration for admins (see
[Admin](layout.md)), and about each feed that hasn't been read yet, naming it, and saying what can be missing, or there
wrongly. An `unavailabilities` feed affects conflicts, and, while there's a `holds` feed, available time and the
sessions outside protected time. A `holds` feed affects available time and the sessions outside protected time, e.g.
« ⚠ Le calendrier « Loft » n'a pas encore été lu : des plages disponibles peuvent manquer, et des sessions être
signalées à tort hors plage protégée. »

Opened, it has a group for each kind of thing to settle, each under a divider, with its tag and a heading, then a row
for each one, on one line: when it is, then what it is. The whole row is what's done about it, by clicking it, or with
the keyboard, as one control, which its text names, and which shows when it's hovered or has the focus. Its text has no
links of its own. Only conflicts' rows have a button of their own too, after it, which approves them or un-approves
them.

Each group's tag and heading, then a chevron, are a button that folds the group and unfolds it. The groups are unfolded
whenever the page opens, except the approved conflicts, and stay as they're left while the page is open.

- The conflicts that aren't approved: "conflits", "chevauchements à résoudre", then each one, in the server's order. Its
  row has the day it starts, without its year unless it's another year than today's, then the time its two things
  overlap, in brief on that day (see [What's shown](#whats-shown)), then "·" and its two things' names, joined by "et":
  the unavailability's, or its calendar's name without one, then the session's title, e.g. « sam. 21 nov. 21 h – 1 h ·
  Airbnb et HAUTE RIVE TAKEOVER ». It shows that day, chosen, in the month, with the focus on it, whichever view is
  shown. After it, "approuver" (« approuver le conflit », followed by the row's text, for screen readers) opens a short
  form under the row, with the focus on its field, « Raison », of at most 500 characters, then "approuver", which
  approves the conflict with that reason (see [Approving conflicts](../../server/calendar.md#approving-conflicts)), and
  "annuler", which closes it, as Escape does, and puts the focus back on the row's "approuver". While it's open, the
  row's "approuver" sends it too, as its own "approuver" does. It says what's wrong as the admin forms do (see
  [Forms](layout.md#forms)), e.g. « Indiquez la raison. » when it's sent empty, and its buttons, and the row's
  "approuver", are greyed out while it's sent. Only one conflict's form is open at a time: opening another one's closes
  it, and so does folding the conflicts, or its conflict leaving the group, e.g. when the conflicts are read again, and
  what was typed in it is lost. Once the conflict is approved, it moves to the approved conflicts, screen readers
  announce « Conflit approuvé. », and the focus goes to the approved conflicts' heading when no conflict is left to
  settle, or else, unless the conflicts are folded by then, to the next conflict's row, or else the one before.
- The sessions outside protected time (see [Protected time](../../server/calendar.md#protected-time)): "hors plage
  protégée", "sessions à protéger ou à déplacer", then each one, in the server's order. Its row has the day the session
  starts, without its year unless it's another year than today's, then its times in brief on that day, "·" and its
  title, e.g. « sam. 21 nov. 21 h – 1 h · HAUTE RIVE TAKEOVER ». It shows that day, as a conflict's row does.
- The sessions without an assignee (see
  [Sessions without an assignee](../../server/calendar.md#sessions-without-an-assignee)): "sans responsable", "sessions
  à attribuer", then each one, in the server's order. Its row is like that of a session outside protected time, but it
  opens the session's page, where staff and admins give it an assignee.
- The sessions without a date: "sans date", "sessions à placer", then each one, the most recently added first. Its row
  has "à déterminer" as when it is, then its title, "·", its sets' performers, set by set, the sets separated by "·",
  and its duration, e.g. « à déterminer LES SŒURS ONDES TAKEOVER · Ondine · Écume, 3 h 00 min ». It opens the session's
  page.
- Last, the approved conflicts, which don't need settling, but don't vanish without a trace: "conflits approuvés", in
  its grey tag, without a heading after it. Unfolded, each one, in the server's order, has the row of a conflict that
  isn't approved, then, in grey, who approved it, when, without the year unless it's another year than today's, and
  why, e.g. « approuvé par louis@example.com le sam. 28 nov. : L'artiste est l'invité qui séjourne au studio », then
  "désapprouver" (« désapprouver le conflit », followed by the row's text, for screen readers), which un-approves it
  right away, without asking to confirm: it moves back to the conflicts to settle, screen readers announce
  « Conflit désapprouvé. », and the focus goes to its "approuver", or to the conflicts' heading while they're folded.
  While the un-approval is sent, "désapprouver" is greyed out (see
  [Controls that can't be used](layout.md#controls-that-cant-be-used)). When that fails, the row says why.

Residents can't approve or un-approve conflicts (see
[Approving conflicts](../../server/calendar.md#approving-conflicts)): "approuver" and "désapprouver" are greyed out for
them, saying « Les résidents ne peuvent pas approuver un conflit. » and « Les résidents ne peuvent pas désapprouver un
conflit. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).

## The toolbar

With the month: "←" and "→" ("mois précédent" and "mois suivant" for screen readers), which can't go beyond the months
the server takes, the month, e.g. "novembre 2026", and "aujourd'hui", which shows today's month and chooses today. With
the list: "À venir" in their place. Screen readers announce the month, or "À venir", when it changes.

Then "mois" and "liste" ("Vue" for screen readers), which show the month and the list, the one shown being pressed, and
doing nothing. Then "↻" ("relire les calendriers externes" for screen readers), which has the server read every feed
again (see [Reading the feeds](../../server/calendar.md#reading-the-feeds)), then reads the calendar again. While the
feeds are read, its arrow turns, unless the browser asks for less motion, and it's greyed out (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)). Screen readers announce « Lecture des calendriers
externes… », then « Calendriers externes relus. », or which feeds couldn't be read, e.g. « Calendriers externes relus,
sauf « Séjours » : voir « À régler ». ». These buttons are at the same place whichever view is shown: at the toolbar's
end, or on phones, on its first line, "↻" at its end.

## The month

A table with the days of the week, "dim" to "sam", then the weeks that have the month's days. The days of the months
before and after are faded out, with what's on them. Today stands out.

Each day lists what takes some of it, each with its part of the day and its name (see [What's shown](#whats-shown)), and
the stretches of its available time (see [Availability](#availability)), in order of when each starts on the day, what
started on an earlier day first: things by start, then end, and before a stretch that starts when they do. A session
also has its sets' performers, cut short when they don't fit. A thing that's in a conflict that isn't approved has
"conflit" on the days the time it overlaps the other thing takes some of. Screen readers read each thing's kind before
it, « , calendrier » or « , avec » between its title and its calendar or performers, then « , non annoncée » after a
session that isn't announced, and « , hors plage protégée » after a session outside protected time, before "conflit",
e.g. « indisponible : RÉPARATION, calendrier Calendrier de l'équipe », « session : HAUTE RIVE TAKEOVER, avec Aurore,
Brume », « ma session : LIVE PERFORMANCE, avec Ondine, non annoncée, hors plage protégée ».

What lasts until the end of the day, 00:00, or later stretches down to fill the room left in the day: things, e.g.
"toute la journée", "dès 15 h" or "21 h – 1 h", and available time, "disponible" or "dispo dès 11 h". When several do,
they share that room equally, and what follows them goes below them, at the bottom of the day. The rest is as tall as
its words.

Clicking a day chooses it, and clicking it again unchooses it. Clicking a session opens its page, without choosing its
day.

From today on, each day of the grid has a "+" next to its number, always shown ("nouvelle session le jeudi 19 novembre
2026" for screen readers), which chooses the day, without unchoosing it, and opens the form for a new session on it (see
[A new session](#a-new-session)). Residents, who can't add sessions, can't use it: it's greyed out, and says « Les
résidents ne peuvent pas créer de session. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).

With the keyboard, the month is one stop: Tab goes to the chosen day, or else to today, when it's in the month's grid,
or else to the month's first day. The arrows move between days, within the grid, and Enter or Space chooses the day, or
unchooses it. Tab from a day goes to its "+", if it has one, which the arrows move from as from its day, but never to.
Screen readers name the table by its month, and each day by its date, e.g. "jeudi 19 novembre 2026", say which one is
today, and which one is chosen, and read what's on it. The sessions' links in the month are left out of the keyboard's
way, since the chosen day has them.

### On phones

On narrow screens like phones, each day of the month shows its number, its "+", and marks in place of the words of
what's on it: a small square for each thing, in the month's order, which looks like the thing does on wider screens, in
its colors, a session's being those of its status, with a border that stands out from the page, dashed for a session
that isn't announced. The team member's own sessions have a « ★ » on their square, sessions outside protected time are
striped, and a thing has a red frame when it has "conflit" on the day. The legend, once unfolded, shows them, with
"jouée" and "annulée" too. Then a green circle when the day has available time. Screen readers still read the day's
words, as its description, and the chosen day writes them. Tapping a day chooses it, or unchooses it, the month having
no links to sessions there.


### Availability

Available time is the calendar's (see [Availability](../../server/calendar.md#availability)): the page cuts its
stretches at each midnight, so that each day has its own, from 00:00 to 00:00.

The month shows the available time of its own days, not that of the months before and after, each stretch as a block of
a single green, as a thing is a block in its color: "disponible" for a day that's all available time, or else "dispo
jusqu'à 15 h", "dispo dès 11 h" or "dispo 11 h – 15 h".

## The chosen day

Under the month, the chosen day, with the day as its heading, e.g. "jeudi 19 novembre 2026", and "aujourd'hui" for
today, and a "×" ("fermer le jour" for screen readers) that unchooses it, which puts the focus back on the day in the
month. Choosing a day, in the month, from a row of "À régler" or of the list, or by adding a session, brings the chosen
day's heading into view, when it isn't already, as far as the day in the month stays in view too. It has a row for each
thing that takes some of the day, and each stretch of its available time (see [Availability](#availability)), even on a
day of the month before or after, in the month's order.

A thing's row has:

- its kind, "session", "★ session" or "indisponible", in a tag in its colors and with its shape, a session's in its
  status colors, striped when it's outside protected time, framed in red when it's in a conflict that isn't approved
  (see [What's shown](#whats-shown));
- its times, in full on that day (see [What's shown](#whats-shown));
- for a session, its title, linking to its page, then its status, unless it's planned, and its sets' performers; for an
  unavailability, its name;
- for a session, on a line of its own, who's responsible for it (see [Assignees](../../server/sessions.md#assignees)):
  "responsable :", or "responsables :" for several, and its assignees as Sessions shows them (see
  [Sessions](sessions.md)), with "vous" in place of the team member's own, e.g.
  « responsables : vous, louis@example.com », or else "sans responsable";
- for a session that isn't announced, "non annoncée", then for a session outside protected time (see
  [À régler](#à-régler)), on each day it takes, "hors plage protégée", each on a line of its own;
- for each other thing it's in conflict with, during some of the day, "conflit avec" that thing, e.g. « conflit avec la
  session HAUTE RIVE TAKEOVER », « conflit avec l'indisponibilité RÉPARATION (Calendrier de l'équipe) », or, in grey
  when that conflict is approved, "conflit approuvé avec" that thing, then its reason, e.g. « conflit approuvé avec
  l'indisponibilité Séjour (Séjours) : L'artiste est l'invité qui séjourne au studio ».

A stretch's row has "disponible", in a green tag, and the stretch, "toute la journée", or e.g. "jusqu'à 15 h". On a day
without anything, « Rien ce jour-là. ».

### A new session

A day's "+" opens a short form for a new session, "Nouvelle session", under the chosen day's things, and puts the focus
on its heading. It adds the session with only what's needed to add one, and its assignees, without sets, and with its
other fields empty (see [`POST /api/admin/sessions`](../../server/sessions.md#post-apiadminsessions)): the rest is added
on its page, which its link on the chosen day leads to. Its fields are:

- "Quand", as in the session form (see [The session form](sessions.md#the-session-form)), without "date à déterminer",
  both dates being the chosen day as the form opens.
- "Responsables", as in the session form (see [The session form](sessions.md#the-session-form)), starting with the team
  member.
- "Type", as in the session form (see [The session form](sessions.md#the-session-form)).
- "Collectif", only for a takeover, as in the session form. When the collectives can't be loaded, the form says so, and
  none can be picked.
- "Nom", only for "Autre", which needs one (see [Types and names](../../server/sessions.md#types-and-names)).

It says what's wrong as the admin forms do (see [Forms](layout.md#forms)), and names what the server says is in the way
as the session form does (see [Errors, in Sessions](sessions.md#errors)), e.g. the session the new one would overlap,
linking to it. "créer" adds the session, then closes the form, chooses the day the session starts on, with the focus on
it in the month, which first shows that day's month when the day isn't in its grid, and reads the calendar again, which
then shows the session there. "annuler" closes the form, which puts the focus back on the day's "+". Choosing another
day, or none, or showing the list, closes it too, and what was typed in it is lost.

## The list

The sessions and unavailabilities of the year ahead (see [The calendar](../../server/calendar.md#the-calendar)), the
365 days from today, month by month: each month of these days where something is listed, by its name, e.g. "novembre
2026", then a row for each thing. A month where nothing is listed, or several in a row, are one line instead, e.g.
« Rien en janvier 2027. », « Rien d'avril à novembre 2027. », or over two years, « Rien de décembre 2026 à février
2027. ». Available time isn't listed: the month shows it.

Each thing is listed once, on the first of these days it takes some of: the day it starts, or today for something that
started before. Things are in order of their start, then of their end. A thing's row is in columns, which start at the
same place on every row: the day, without its year, which its month gives; its kind, in its tag, as the chosen day has
it (see [The chosen day](#the-chosen-day)); its times in brief on that day (see [What's shown](#whats-shown)); then what
it is, which goes under the rest on narrow screens like phones:

- for a session, its title, then its status, unless it's planned, in the [status colors](layout.md#status-colors), then
  "·" and its sets' performers, set by set, the sets separated by "·", and for a session outside protected time (see
  [À régler](#à-régler)), "·" and "hors plage protégée"; for an unavailability, its title, then its calendar, or its
  calendar's name alone (see [What's shown](#whats-shown));
- for each other thing it's in a conflict that isn't approved with, "·" and, in red, "conflit avec" that thing's name,
  as in "À régler", and, when their overlap doesn't take some of the row's day, the day it starts, without its year
  unless it's another year than the row's day's;
- for a session, on a line of its own, who's responsible for it, as the chosen day says (see
  [The chosen day](#the-chosen-day)), then for a session that isn't announced, "non annoncée", on a line of its own.

E.g. « mar. 1 déc. | indisponible | 15 h → mer. 2 | Airbnb Séjours · conflit avec SYNTH MEETUPS · conflit avec GUEST
MIXES (mer. 2 déc.) », or « sam. 21 nov. | ★ session | 21 h – 1 h | HAUTE RIVE TAKEOVER · Aurore, Brume · Cyan · hors
plage protégée / responsable : vous / non annoncée ».

As in "À régler", the whole row is one control, whose text has no links of its own: it shows the row's day, chosen, in
the month, with the focus on it, where the chosen day links to a session's page. Screen readers name the list by the
toolbar's heading, "À venir".

## Subscribing

In the legend, "session", "mes sessions", "indisponible" and "disponible" are each followed by a small icon, a calendar
with a plus, in the legend's grey, which stands out when it's hovered or has the focus. It's a link to the team member's
own calendar of the sessions, of the sessions they're assigned to, of the unavailabilities, or of the available time,
which opens the calendar app, as Programmation's does: `webcal://<site's host>/<path>?token=<token>`, with the
calendar's path (see [The team's calendars](../../server/team-calendars.md)). Screen readers name them « s'abonner au
calendrier » followed by « des sessions », « de mes sessions », « des indisponibilités » or « des disponibilités »,
which the browser also shows when they're hovered. They're only there once the team member's token is read, and not at all when it can't be. Intégrations
says that the links are personal, and replaces them (see [Calendriers, in Intégrations](integrations.md#calendriers)).

## Loading and errors

When the calendar can't be read, the page says why at its top, until it's read again. Likewise, when the conflicts
can't be read, « Les conflits n'ont pas pu être chargés : … », until they're read again, and when the feeds can't be
read again, « Les calendriers externes n'ont pas pu être relus : … », until "↻" is used again.

The conflicts are read on their own, those of the year ahead, whatever the view and the month. "À régler" shows the
last calendar read, whatever its days, and the last conflicts read, once either one is read, and nothing before. The
month and the chosen day only show what a calendar read for the month's days has: until then, its days show only their
numbers, and their "+", and the chosen day only its heading, and the form for a new session, which doesn't wait for the
calendar. Likewise, the list only shows what a calendar read for its days has, and nothing until then. Their things are
only shown in conflict once the conflicts are read. Going back to what was shown just before, e.g. from a day shown from
the list to the list, shows it as it last showed it, while it's read again.

Approving a conflict, or un-approving it, shows what the server answers right away, then reads the conflicts again: a
reading of them that was under way no longer counts.

## Endpoints

- `GET /api/admin/calendar`, for the days of the month's grid, within those the server takes, or for the list, from today
  to 364 days later. It's read when the page opens, when the view or the month changes, when a new session is added,
  once the feeds have been read again with "↻", and when the browser's tab is shown again, at most once a minute.
- `GET /api/admin/calendar/conflicts`, for the conflicts of the year ahead, approved or not. They're read when the page
  opens, when a new session is added, once the feeds have been read again with "↻", once a conflict is approved or
  un-approved, and when the browser's tab is shown again, at most once a minute.
- `PUT /api/admin/calendar/conflicts/:id/approval`, from a conflict's "approuver", and
  `DELETE /api/admin/calendar/conflicts/:id/approval`, from "désapprouver".
- `POST /api/admin/calendar/feeds/refresh`, from "↻".
- `GET /api/admin/collectives` and `GET /api/admin/team-members`, to pick a takeover's collective and the session's
  assignees, each time the form for a new session opens, and `POST /api/admin/sessions`, to add the session.
- `GET /api/admin/ics-subscription-token`, for the legend's links, when the page opens.
