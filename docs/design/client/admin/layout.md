# Admin

This part of the site provides the tools Parking Radio's team uses to run the project. It lives under
`/admin`, which the public pages don't link to. The whole team uses the admin pages, whatever their role: besides
the admin role, "admin" names this part of the site and what's named after it (see [The team](../../server/team.md)).

Every admin page requires being logged in as a team member. Logged out, a page shows a login form in its place, and
once logged in it shows the page that was asked for. This includes a session that ends while a page is open, e.g. when
it expires or when the team member logs out in another tab (see [Sessions](../../server/team.md#sessions)): as soon as a
request to a team endpoint fails because there's no session (see
[Conventions](../../server/README.md#conventions)), the page gives way to the login form, losing what wasn't saved, with
a notice saying that the session ended. Logging in then shows the page again, loaded anew. When the pages can't tell
whether there's a session, e.g. because the server can't be reached, they say so in place of the page, rather than
showing the login form.

The login form asks for the team member's email and password. Sending it with a field empty sends nothing, and says so
under each, « Indiquez votre adresse e-mail. » or « Indiquez votre mot de passe. », as the admin pages' other forms do
(see [Forms](#forms)). Above « se connecter », a Cloudflare Turnstile checks that they're a person, as on
[Appliquer](../appliquer.md): its checkbox is only shown when Cloudflare needs them to click it, and no room is kept for
it until then. The form can't be sent until Turnstile has vouched for them, and says so if they try: « La vérification
anti-robot n'est pas terminée. Attendez quelques secondes, ou rechargez la page si elle n'apparaît pas. » Nor can it be
sent when the configuration, which has Turnstile's site key, can't be fetched (see
[Configuration](../architecture.md#configuration)): it then says « La connexion n'est pas possible pour le moment.
Rechargez la page. » After any failed attempt, it shows why, and gets a new token, since Cloudflare only accepts each
one once (see [`POST /api/auth/login`](../../server/team.md#post-apiauthlogin)). When it's reached from `/accept-invite`
once a password is saved, its « Courriel » has the invited address, which the page passes along without putting it in
the URL (see [Accepting an invite](equipe.md#accepting-an-invite)).

The public pages don't load the admin pages, nor the pages at `/accept-invite` and `/autoriser`, which load together the
first time one of them opens. When they can't be loaded, they say so in their place: « La page n'a pas pu être chargée.
Rechargez la page pour réessayer. »

The admin pages keep the site's navigation bar. Once logged in, they also have a menu, which lists the sections the team
member's [role](../../server/team.md#roles) is for, in this order, followed by their email and a "se déconnecter"
button:

- [Calendrier](calendrier.md)
- [Candidatures](candidatures.md)
- [Sessions](sessions.md)
- [Sets](sets.md)
- [Artistes](artistes.md)
- [Rotation radio](rotation.md), for staff and admins
- [En direct](direct.md), for staff and admins
- [Intégrations](integrations.md)
- [Équipe](equipe.md), for admins
- [Configuration](configuration.md), for admins

`/admin` shows the first section, Calendrier.

The menu is a column to the left of the section. It stays in place as the page scrolls, clear of the bars that stay on
screen, and scrolls on its own when it's taller than the room they leave it. On narrow screens, where the navigation
links move behind the navigation bar's menu button (see [Navigation bar](../architecture.md#navigation-bar)), the menu
is there instead, above these links, with a line between the two: in the full-screen menu, as a section of its own,
white on black, centred, in smaller type than the links, its sections in rows, then the team member's email and
"se déconnecter", and the current section black on white, or in the legacy bar's drawer (see
[Navigation bar (legacy)](../navigation-bar-legacy.md)), as in the column. Logging out, or the session ending, closes
the navigation bar's menu.

An address under `/admin` that isn't one of its pages, and a page the team member's role isn't for, e.g. a section's,
or for a resident the pages that add a session, an artist, a collective or an application (see
[Sessions](sessions.md#the-session-form), [Artistes](artistes.md#adding-an-artist) and [Candidatures](candidatures.md)),
when its address is typed in, show [Page introuvable](../not-found.md) in the section's place, with the menu, once
logged in: logged out, they show the login form first, like the admin pages. The role is read again each time an admin
page opens, when the browser's tab is shown again, at most once a minute, and as soon as the server refuses a request
with 403, e.g. because of the role, or because a session isn't the resident's (see
[Conventions](../../server/README.md#conventions)), so that what's shown follows a change of role, a page that's no
longer for it included, which gives way to Page introuvable, losing what wasn't saved.

While there are conflicts that aren't approved (see [Conflicts](../../server/calendar.md#conflicts)), "calendrier" has a
red badge with how many there are, which screen readers read along with it, e.g. « calendrier, 2 conflits ». The number
is read again each time an admin page opens, and when the browser's tab is shown again, at most once a minute; on
Calendrier, it's the number of conflicts "À régler" shows in its red tag. When it can't be read, the badge stays as it
was, and there's none until it's been read once. When the menu is behind the navigation bar's menu button, that button
has the badge too, at its top right corner, while the navigation bar's menu is closed, and screen readers read it along
with the button, e.g. « menu, 2 conflits ».

When logging out fails, the team member stays logged in, and the menu says so under "se déconnecter". The navigation
bar's menu, if it's open, stays open.

The admin pages show "-" in place of what the team left out of an artist's or a collective's profile (see
[Profiles](../../server/artists.md#profiles) and [Profiles](../../server/collectives.md#profiles)), or only the city or
the country, when the other one is, and in place of a collective's genres when its artists have none.

The admin pages take dates and times in Québec time, as they show them (see
[Dates, times and durations](../architecture.md#dates-times-and-durations)). Short days never break across lines either,
e.g. "mer. 2 déc.", so that lines only break between times, durations and days, as in "15 h – mer. 2 déc., 11 h".

## Searching lists

The lists of artists and collectives, of applications, of sessions and of sets (see [Artistes](artistes.md),
[Candidatures](candidatures.md), [Sessions](sessions.md) and [Sets](sets.md)), find the entries that have every word
searched for, on its own or in a longer word (e.g. "mar" in "mardi"), in any of the fields searched, whatever their case
and accents, with "œ" and "æ" the same as "oe" and "ae", and allowing for about one typo every 5 letters.

A day of the month with a month or a weekday next to it, before or after it, or a weekday on one side and a month on the
other (e.g. "26 déc", "déc 26", "sam 26" or "sam. 26 déc."), with or without the year after them, is searched as a date,
which counts as one word: it finds only the entries with that day written out in one field (e.g.
"samedi 26 décembre 2026"), not those that merely have "26" and "déc" somewhere, or "samedi 26" without a month after it
("sam 26" finds "samedi 26 décembre 2026", whatever the month, but not "samedi 26 ou dimanche 27"). Months and weekdays
are in French, written out or by their first three letters or more, as long as no other month, or no other weekday,
starts with them (e.g. "sept", "juil" or "sam", but not "jui"). "mar" can be either: "mar 5" finds March 5th and
Tuesdays the 5th, but "mar 5 jan" only Tuesday, January 5th, and "jeu 5 mar" Thursday, March 5th. The day can be written
"1er" or "01". Words are read from left to right, so "déc 26 janv 3" is the dates "déc 26" and "janv 3", and "3 déc 26"
the date "3 déc", then the word "26".

The search and the order are kept in the page's address, along with the status of applications, sessions or sets,
whether sessions are announced, whose sessions are shown, and whether sets are ℗picks or unlisted, so that going back to
a list from one of its entries with the browser's back button finds it as it was. The address's parameters are `search`
(what's searched for), `sort` (the column the list is sorted by, as each page names it), `order` (`asc` or `desc`, which
only counts along with `sort`), `status` (as the server names it, e.g. `accepted`, or `all` for every status),
`announced` and `assignee` (see [Sessions](sessions.md#the-list)), and `staffPick` and `unlisted` (see
[Sets](sets.md#the-list)). A value the page doesn't know is ignored, as if the parameter weren't there.

Without `status`, a list that has statuses shows its default view, which its page names; picking that status with its
button gives the same view. Without `sort`, a list is in the order its page gives, for the status shown when it has
statuses. `sort` without `order` sorts that way when it names the column that order is by, and in ascending order
otherwise.

## Going through a list

The pages of applications, of sessions and of sets go through the list they were opened from (see
[Going through the list, in Candidatures](candidatures.md#going-through-the-list),
[in Sessions](sessions.md#going-through-the-list) and [in Sets](sets.md#going-through-the-list)). The list's links to
them give, in their address, its status, even for its default view, and its other parameters (see
[Searching lists](#searching-lists)). When such a page's address has a status the list knows, the link back to the list
above its title, e.g. "← candidatures", shows the list with the list's parameters, and « ← précédente » and
« suivante → » lead to the entries before and after this one in that list, keeping the list's parameters in their
address, with this one's place between them, e.g. « 3 / 12 » (« 3 sur 12 » for screen readers, which also describes the
two arrows). The first one's « précédente » and the last one's « suivante » can't be used (see
[Controls that can't be used](#controls-that-cant-be-used)). Without such a status, e.g. from another section's page,
the link back shows the list as it opens, and the page has nothing else to go through it.

The list is the one when the page opens: the entry keeps its place in the list's order even when the list doesn't show
it, e.g. once an application has been accepted while going through the new ones. Other entries that have left it are
skipped: after accepting the 5th of 12 new applications, « suivante » shows the next one as the 5th of 11, and its
« précédente » leads to the 4th.

After « précédente » or « suivante », the keyboard's focus is on the same one on the page it leads to, or else on the
other one if it can be used, e.g. « précédente » once « suivante » has led to the last entry, so that going through the
list takes one key for each entry. It gets there once they can be used, unless it was put elsewhere in the meantime, but
not when the browser goes back or forward to the page, or loads it again.

## Tables

On narrow screens like phones, a list in a table that's too wide for the screen scrolls sideways on its own, rather
than making the page scroll sideways. What's across a whole table, e.g. the line under a row, stays within the screen,
wherever the table is scrolled to, or on wider screens, where a table can be wider than the page, wherever the page is.

## Status colors

Wherever the admin pages list applications, sessions or sets, or show them, e.g. in [Calendrier](calendrier.md), those
that are done, their rows or their blocks, are greyed out, text, links and background, and rejected applications and
cancelled sessions and sets are faded out the same way, in a color of their own, yellow, so that the two are told apart
at a glance. Each one also has its status written, so that it isn't told by color alone, except in Calendrier's month on
narrow screens like phones, whose sessions are marks, told apart by their colors, which its legend names: the chosen day
writes their status, and screen readers read it with the day (see [On phones, in Calendrier](calendrier.md#on-phones)).

Buttons that change a status, e.g. on a session's page, show the status the entry has in black, even when it can't be
picked (see [Controls that can't be used](#controls-that-cant-be-used)), e.g. an application's that its sets give it,
and the others only turn grey while hovered, rather than black like other buttons, so that the one just clicked doesn't
look picked when the entry doesn't get that status, e.g. when saving it fails.

## Toggle buttons

A toggle button, e.g. a set's "℗pick" (see [Sets](sets.md#a-sets-page)), is a single button that's on or off, which
clicking turns off or on. It's black while it's on, as status buttons show the status an entry has (see
[Status colors](#status-colors)), and white while it's off, turning only grey while hovered, so that it doesn't look on
right after it's turned off. Screen readers read it as a toggle button, pressed or not. Greyed out (see
[Controls that can't be used](#controls-that-cant-be-used)), it still shows whether it's on.

## Warnings

A warning, about something that's probably a mistake but that doesn't prevent anything, e.g. a session's sets that add up
to more than it (see [Sessions](sessions.md#a-sessions-page)), is a sentence that starts with a "⚠", in brown, set apart
like the pages' other notices, so that it isn't told by color alone either.

## Tooltips

Some controls have a tooltip, under them, or above them when there's no room below, e.g. to say why they can't be used
(see [Controls that can't be used](#controls-that-cant-be-used)). It shows while the control is hovered with a mouse, or
has the keyboard's focus, and stays while the pointer moves onto it. On touch screens, tapping the control, with a finger
or a pen, shows it until the next tap, wherever it lands, the control included, or until the focus leaves the control.
Tapping the tooltip only hides it: what's under it isn't tapped. Escape hides it, even while the control is hovered or
focused. Screen readers read it as the control's description. Only controls that do nothing else when they're clicked
have one, and text fields, e.g. a set's "décalage (s)" (see [A set's form, in Sessions](sessions.md#a-sets-form)),
whose tooltip shows while they're hovered with a mouse, or have the focus, however they got it, a tap included.

A link that shows only a symbol, e.g. a set's "→" on its session's page, can have one too, e.g. « Ouvrir le set », which
shows while it's hovered with a mouse, or has the keyboard's focus, but not on touch screens, where tapping it only
follows it. Screen readers skip it, since the link's name already says where it leads.

## Controls that can't be used

A control that a rule keeps from being used, e.g. "ajouter un set" while a session is cancelled, stays where it is,
greyed out, and its tooltip says why (see [Tooltips](#tooltips)), rather than the page explaining the rule in a
sentence. It keeps the keyboard's focus, so that its tooltip can be read, and screen readers announce it as unavailable.
Clicking it does nothing. A control that can't be used for a moment, e.g. while a change is saved, is only greyed out,
without a tooltip, and so is one whose reason what's next to it already says, e.g. « suivante » on the last entry of a
list, next to that entry's place in it (see [Going through a list](#going-through-a-list)). A button that can't be used
for a moment, e.g. « enregistrer » once it's pressed, keeps the keyboard's focus, as one that a rule keeps from being
used does, so that the keyboard's place isn't lost, and screen readers announce it as unavailable. Pressing it does
nothing, nor does Enter in the form it sends. An option that a rule keeps from being picked in a list of options, e.g. a
rejected application in a planned set's form, is listed greyed out, and screen readers announce it as unavailable.

A control that residents can't use (see [Roles](../../server/team.md#roles)), e.g. « supprimer l'artiste », is greyed
out for them like one that a rule keeps from being used, and its tooltip says that residents can't do it, without
naming who can, e.g. « Les résidents ne peuvent pas supprimer un artiste. ». What's around it stays, e.g. what deleting
the artist would do. Likewise, residents only change the sessions they're assigned to (see
[Assignees](../../server/sessions.md#assignees)): every control that changes another session, or its sets, is greyed
out for them, saying « Les résidents ne peuvent modifier que les sessions qui leur sont attribuées. », without the page
saying it otherwise, and the fields that pick a session to change, e.g. the one that moves a set to another session,
only offer theirs. An application's « modifier » says instead what residents can change of it (see
[Candidatures](candidatures.md)). Why residents can't use a control takes precedence over why a rule keeps it from
being used, e.g. a cancelled session's, and a control that residents can't use at all, whatever the session, says so
even about another session, or its sets, e.g. a set's "℗pick" (see [Sets](sets.md#a-sets-page)).

A dropdown that a rule keeps from being used in every row of a list, e.g. the statuses of a cancelled session's sets, is
replaced by its value, written out, and the list says why once, above it, rather than in a tooltip, whatever the role.
Dropdowns that residents can't use, e.g. the statuses of the sets of a session that isn't theirs, stay dropdowns,
greyed out, each saying why.

## Errors of actions

When an action fails, e.g. changing a status or deleting an entry, the page says why next to the control that was used,
rather than at its top: right above or under it, or its group of buttons, or its form, or on a line across the table,
under its row. In the lists of applications, sessions and sets, and in Équipe, that line is brought into view, and so is
why [Calendrier](calendrier.md#loading-and-errors) couldn't read the calendar feeds again. In a list that's searched or
filtered, the error shows above the list when its entry is no longer listed. A session's sets say it above them all (see
[A session's page](sessions.md#a-sessions-page)). Screen readers announce it.

## Reordering

Some lists whose order counts, e.g. a set's performers, are reordered by dragging their items by a handle, a block of
dots at the start of each item: with a mouse, or on a touch screen once it's held for a moment. A set's performers and
a collective's artists are also numbered. Only the handle starts a drag, so that elsewhere the items' links and buttons
work as usual, and swiping scrolls the page. The item moves to where it's dropped, and the others make room for it, but
the list's order only changes once it's dropped. An item goes to the place of the item it's over. What a list shows
between its items, e.g. the rotation's days, stays where it is while an item is moved, and isn't a place. Escape puts
the item back. Dragging with a mouse or a finger doesn't scroll the page, since the lists are short, except in the
radio's rotation (see [Rotation radio](rotation.md)), which can be longer than the screen: there, the page scrolls while
an item is dragged near the screen's top or bottom.

The handle also works with the keyboard: Space or Enter picks the item up, the up and down arrows move it one place, and
Space, Enter or Tab drops it, while moving the focus elsewhere, e.g. by clicking, puts it back. The focus stays on the
handle. Screen readers name the handle after its item, e.g. "réordonner Aurore", describe how to use it with the
keyboard, and announce, in French, when the item is picked up, each place it's moved to, and where it's dropped, or that
it's put back, with its place, e.g. « Aurore est maintenant en position 2 sur 3. ».

While a list can't be changed for a moment, e.g. while it's sent, or while a move is saved, its handles are greyed out
(see [Controls that can't be used](#controls-that-cant-be-used)).

## Search fields

A search field, e.g. an artist's « Pays » or a takeover's « Collectif », picks one of the options listed under it:
what's typed only finds one. The highlighted option is the first one found, or the one picked while nothing is typed, or
none when the one picked isn't listed, e.g. a set's link in « SoundCloud », so that Enter doesn't replace it, and the
arrow keys and the mouse move it. Opening the list brings it into view with its field, as far as there's room, and
picking an option keeps the field in view. Enter, Tab, or a click on an option picks it. Enter and a click then select
its name in the field, so that typing looks for another one. Tab moves on instead, without picking anything while
nothing is typed and the arrow keys haven't moved the highlight since the last keystroke, e.g. once the list is only
opened, so that going through a form with the keyboard doesn't pick an option by accident. Leaving the field any other
way, e.g. by clicking elsewhere, picks the option whose name is exactly what's typed, whatever its case and accents, or,
in a field that takes links, e.g. a set's « SoundCloud », the option that the link typed stands for. Otherwise what's
typed stays, and is an error (see [Forms](#forms)), until an option is picked, Escape drops it and shows the option
picked again, its name selected too, or it's changed to what leaving the field would pick, or to nothing. Leaving the
field with nothing typed keeps the option picked. A field that links to the option picked, e.g. a session's « Événement
RA », does so on a single line under it, kept while none is picked, so that picking one as the field is left, e.g. by
clicking a button under it, doesn't move that button. A button that would act without what's typed in a search field,
e.g. one that creates a set from the application picked, or the rotation's « enregistrer », can't be used while that
field has what's typed but not picked, and its tooltip says so (see [Controls that can't be
used](#controls-that-cant-be-used)).

## Forms

The forms for artists, collectives, applications, sessions and sets check what's in them as the server does, for
immediate feedback. A field, or a group of fields, e.g. a session's « Quand », says what's wrong with it once it's left
with something in it, e.g. an end before the start, and a photo or a flyer as soon as it's chosen. A group is left once
the focus, or a click, goes outside it: using what's in it, e.g. its « ajouter », a "×" or a checkbox, or clicking its
own blank space, isn't leaving it. That a field is missing, e.g. « Indiquez l'heure de début. », only shows once the
form is sent, even once it's been left, or emptied, so that filling a form in doesn't turn it red. A field has something
in it as soon as anything is typed in it: what's typed but can't be read, e.g. a date or a time that's only partly
typed, is wrong rather than missing, even where the field can be left empty, e.g. « La durée est invalide. », and so is
what's typed in a search field but not picked from its list, e.g. « Choisissez un pays dans la liste. » (see
[Search fields](#search-fields)). The errors that show update as their fields change. Sending a form with errors shows
every one of them, and brings the focus to the first field to fix. The server's check is the one that counts: if it
refuses what the form accepted, the form shows the server's message.

These forms open without waiting for the lists their fields pick from, e.g. the artists, which they load each time they
open. A field that picks from them, or whose changes fill in another field from them, e.g. a set's artists, which give
it its genres and its application, can't be used for a moment, showing what the form has rather than what it says when
there's nothing to pick, until they're loaded, or can't be (see [Controls that can't be
used](#controls-that-cant-be-used)), while the other fields can be filled in, and the form sent. Its page says what the
field does when they can't be loaded, and when it can be used before, e.g. a session's event on RA, which can take long
to read. A form whose start depends on those lists, e.g. on an artist picked from its page's address, waits for them
instead.

Saving a form that changes an item, rather than adding one, sends only the fields that were changed in it, and when none
was, sends nothing and only closes the form: the server records who changed an item, and when, even when nothing changes
(see [Changes, in Conventions](../../server/README.md#conventions)). So a form doesn't undo another team member's
change made since it opened, even one the page has shown since, unless it changes the same field. A field is changed
when what the form would send of it differs from what it would have sent of the item as it was when the form opened,
or, for a field it has saved since while staying open (e.g. when only the photo couldn't be saved), as it was saved:
spaces typed around a name, which the server trims, or a time slot added but left empty, which the form drops, aren't
changes, and neither is a field changed then put back as it was. A session's « Quand » counts as one field.

## Endpoints

- `GET /api/admin/me`, to know whether there's a session, and the team member's id, email and role; the pages use the
  id to tell what's assigned to them (see [Assignees](../../server/sessions.md#assignees)).
- `POST /api/auth/login`, from the login form.
- `POST /api/auth/logout`, from "se déconnecter".
- `GET /api/admin/calendar/conflicts?approved=false`, for the badge on "calendrier": its `total`.
