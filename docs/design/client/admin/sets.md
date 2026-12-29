# Sets

At `/admin/sets`: the sets on their own, whatever their session (see
[Sets, in Sessions](../../server/sessions.md#sets)). A set's status is shown as "planifié", "joué" or "annulé", and its
rows are colored by status (see [Status colors](layout.md#status-colors)). The staff picks (see
[Staff picks, in Sessions](../../server/sessions.md#staff-picks)) are called "℗picks", with the character "℗" (U+2117).
Sets are named as outside their session's page, with their session's title and day, e.g. "Set de Aurore, HAUTE RIVE
TAKEOVER, sam. 14 nov. 2026" (see [Names, in Sessions](sessions.md#names)), but for a set's page's title.

## The list

The section lists the sets, each with:

- Its cover (see [Covers, in Sessions](../../server/sessions.md#covers)), small, in 16:9, or a plain grey box of the
  same size when it has none, like [Rotation radio](rotation.md)'s, though smaller, so that the list fits beside the
  menu on a laptop's screen. A ℗pick's has a small "℗" in its top-left corner, white on a black square. Screen readers
  skip it, since the row names the set.
- Its session's day ("Date"), linking to the set's page (see [A set's page](#a-sets-page)), which screen readers read
  with "℗pick" after it for a ℗pick. Under it, an unlisted set (see
  [Unlisted sets, in Sessions](../../server/sessions.md#unlisted-sets)) has a small grey label, "unlisté", which doesn't
  look like a button.
- Its session's title ("Session"), linking to the session's page.
- "Durée", "Artistes", "Prestation", "Genres", "Liens" and "Statut", as a session's set rows show them (see
  [A session's page](sessions.md#a-sessions-page)). Its status is a dropdown that changes it as soon as another status
  is picked, without confirming, as in the list of sessions (see [The list, in Sessions](sessions.md#the-list)): only
  the dropdown that changed is locked while it's saved, and when the status can't be changed, the list says why under
  its row, naming the set, and the row keeps its status (see [Errors of actions](layout.md#errors-of-actions)). A
  resident can't use the dropdowns of the sets of the sessions that aren't theirs, and nobody can un-cancel the set of a
  cancelled session (see [Status, in Sessions](../../server/sessions.md#status)): its dropdown can't be used, and says
  « La session est annulée : on ne peut pas rétablir le set. » (see
  [Controls that can't be used](layout.md#controls-that-cant-be-used)). Nor can a set with a live planned on YouTube be
  cancelled (see [Rules, in Sessions](../../server/sessions.md#rules)): "annulé" is greyed out in its dropdown.

Buttons above the list show only the sets with a status, or all of them ("tous"), with how many there are of each. It
opens on "planifiés", its default view (see [Searching lists](layout.md#searching-lists)). A set whose status no longer
matches what the buttons show leaves the list as soon as that's saved. With "tous", it stays. Next to them, two toggle
buttons, "℗picks" and "unlistés", show only the ℗picks, and only the unlisted sets, while they're on (see
[Toggle buttons](layout.md#toggle-buttons)), and with both on, only the sets that are both. They're off when the list
opens, and the address has `staffPick=true` and `unlisted=true` while they're on, and leaves each out otherwise. The
status buttons and the toggles each count what the search and the others find, e.g. "℗picks (4)".

A field above the list searches the sets (see [Searching lists](layout.md#searching-lists)) by their performers, their
genres, their performance types, their session's title, its takeover's collective, and its day, written out (e.g.
"samedi 14 novembre 2026", which "14 nov" finds), or "date à déterminer". Clicking "Date" (`date`, by session, as the
list of sessions sorts them by date, a session's sets in their order either way), "Session" (`session`, by its title),
"Artistes" (`artists`, by their performers' names, in order) or "Statut" (`status`: planifié, joué, then annulé) sorts
the list by that column, and clicking it again sorts it the other way around. The list opens by date, the earliest first
in "planifiés", and the latest first with another status or "tous", as the list of sessions does.

## A set's page

Clicking a set opens it at `/admin/sets/<id>`, with the list's parameters in its address (see
[Going through a list](layout.md#going-through-a-list)). Its "→" on its session's page opens it too, without them (see
[A session's page, in Sessions](sessions.md#a-sessions-page)). It's titled by its session's title, without its day, then
its performers, e.g. "HAUTE RIVE TAKEOVER : Aurore, Brume et Écume" (see [Names, in Sessions](sessions.md#names)).
Under the title, it says who added it and when, and who last changed it and when, if anyone did. From top to bottom, it
then shows:

- "Statut": its status, as buttons that change it, without confirming, and which team member last changed it, and when.
  While its session is cancelled, "planifié" and "joué" can't be used, and say « La session est annulée : on ne peut pas
  rétablir le set. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).
  While the set has a live planned on YouTube (see [Creating its live on YouTube](#creating-its-live-on-youtube)),
  "annulé" can't be used, and says « Supprimez d'abord le direct prévu sur YouTube. » Changing a set's status
  can change its session's (see [Status, in Sessions](../../server/sessions.md#status)). Under it, likewise, whether the
  set is a ℗pick, as a toggle button, "℗pick" (see [Toggle buttons](layout.md#toggle-buttons)), and which team member
  last changed it, and when. While the set isn't one, and doesn't have both a track on SoundCloud and a video on
  YouTube, the button can't be used, and says « Il faut une piste SoundCloud et une vidéo YouTube pour faire du set un
  ℗pick. » A ℗pick that lost either can still be un-picked. Residents can't use it, which says « Les résidents ne
  peuvent pas choisir les ℗picks. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)). Under it,
  likewise, whether the set is unlisted (see [Unlisted sets, in Sessions](../../server/sessions.md#unlisted-sets)), as a
  toggle button, "unlisté", and which team member last changed it, and when, « Visibilité sur le site changée par … ».
  Unlisting it first asks to confirm, « Unlister ce set ? Il n'apparaîtra plus publiquement sur le site, mais restera
  sur SoundCloud et YouTube. », while listing it again doesn't.
- "Session": its session, named with its day (see [Names, in Sessions](sessions.md#names)), linking to its page, and
  "déplacer", which opens the panel that moves the set to another session under it (see
  [Moving it to another session](#moving-it-to-another-session)).
- "Set": the set's details, which "modifier" changes in a form in their place (see
  [A set's form, in Sessions](sessions.md#a-sets-form)):
  - "Durée": how long it lasts.
  - "Artistes": its performers, each linking to their page, or "-" once they've all been deleted.
  - "Prestation": its performance types.
  - "Genres": its genres.
  - "SoundCloud" and "YouTube": its track and its video, each linking to it, showing its address, or "-" when it has
    none. While the set has no video, "YouTube" also has the live created for it, or what creates one (see
    [Creating its live on YouTube](#creating-its-live-on-youtube)).
  - "Décalage de la vidéo": where its track starts in its video, in seconds, e.g. "4,5 s", or "-4,5 s" when the video
    starts after the track (see [Links, in Sessions](../../server/sessions.md#links)), or "-" when it has no video.
  - "Pochette": its cover (see [Covers, in Sessions](../../server/sessions.md#covers)), in 16:9, or "-" when it has
    none.
  - "Candidatures": the applications it comes from, in the order of the performers, each linking to its page, and named
    after its artist and by when it was received, e.g. "Aurore, reçue le 1 septembre 2026", or "-" when there are none.
  - "Tracklist": all of its tracks, in a list, one per line, or "-" when it has none. When a track takes several lines,
    those after its first one are indented, which tells it from the next track.

  Saving the form closes it, and the details then show the set as it was saved.
- "Supprimer": deletes the set for good, after confirming, then shows the list as "← sets" does when the page goes
  through it (see [Going through the list](#going-through-the-list)), or else its session's page, e.g. when it was
  opened from there. Its artists, and the applications it comes from, stay, which the page says of those it has, e.g.
  « Le set sera supprimé pour de bon. Ses artistes et ses candidatures restent. ». While the set has a live planned on
  YouTube, « supprimer le set » can't be used, saying the same as "annulé".

Once a change is saved that leaves the set's session with sets that add up to more than it, e.g. a longer set, the page
warns of it at the top of "Session", above its session (see [Warnings](layout.md#warnings)), naming the session and
linking to it, e.g. « ⚠ Les sets de HAUTE RIVE TAKEOVER, sam. 14 nov. 2026 durent 4 h 58, plus que la session (4 h). »,
counting them as a session's page does (see [A session's page](sessions.md#a-sessions-page)), until another change is
saved.

A resident only changes the sets of the sessions they're assigned to (see
[Assignees](../../server/sessions.md#assignees)). On the page of another session's set, they can't use its status's
buttons, "unlisté", "déplacer", "modifier", « créer le direct », « supprimer le direct » or « supprimer le set », which
say « Les résidents ne peuvent modifier que les sessions qui leur sont attribuées. » (see [Controls that can't be
used](layout.md#controls-that-cant-be-used)).

Only one form is open at a time on a set's page, the set's, the panel that moves it, or the one that creates its live on
YouTube: opening one closes the other, losing what wasn't saved.

What's in the way of a change is named, and linked to, as [Errors, in Sessions](sessions.md#errors) says, the set's own
session included, since a set's page isn't its session's.

### Moving it to another session

"déplacer" opens the panel that moves the set to another session right under it, titled after the set, e.g. « Déplacer
le set de Aurore ». Its field, "Session", which gets the focus, offers every other session, or for a resident every
other session of theirs, loaded when the panel opens: first the planned ones, in the order of the list of sessions'
default view, then the others, done or cancelled, in the order of its "toutes" view (see
[The list, in Sessions](sessions.md#the-list)). Each one is named as sessions are among others (see
[Names, in Sessions](sessions.md#names)), with its times in short, and its status unless it's planned. The field
searches them as the list of sessions does, and the panel says when they can't be loaded.

The panel's "déplacer" moves the set there, after its sets (see
[Sets' order, in Sessions](../../server/sessions.md#sets-order)). It can't be used until a session is picked, nor while
the session picked is cancelled and the set isn't, saying why (see
[Controls that can't be used](layout.md#controls-that-cant-be-used)): only cancelled sets can be moved into a cancelled
session, and moving a set never changes its status (see [Status, in Sessions](../../server/sessions.md#status)).
"annuler" closes the panel, and gives the focus back to "déplacer". When the set can't be moved, the panel stays open
and says why, naming what's in the way as the page's other errors do.

Once the set is moved, the page shows it in the session it went to, its title included, with a notice at the top of
"Session" that says which session it left, linking to it, until a form opens, or another change is saved, and the focus
goes back to "déplacer".

### Creating its live on YouTube

While a set has no video, its live can be created on YouTube (see
[Broadcasts, in Video](../../server/video.md#broadcasts)), in "YouTube", among its details:

- **Without a live**, « créer le direct » follows the "-", and opens a panel under it. It can't be used for a set that
  isn't "planifié", saying « Seul un set planifié peut avoir un direct. », nor while its session has no date, saying « La
  session n'a pas de date. » (see [Controls that can't be used](layout.md#controls-that-cant-be-used)).
- **With one that hasn't started, as far as the server knows**, it links to it, showing its address, followed by
  « supprimer le direct ». Under it, « Pas encore commencé. Dans OBS, choisissez-le sous « Select Existing Broadcast ».
  Il commencera dès que le stream sera lancé, et deviendra alors la vidéo du set. » For a set that's "joué" or "annulé",
  a warning is there instead (see [Warnings](layout.md#warnings)). "joué": « ⚠ Le site n'a pas vu ce direct commencer.
  Vérifiez dans YouTube Studio s'il a eu lieu : si oui, choisissez sa vidéo avec « modifier », sinon, supprimez-le. »,
  since the server may only have been unable to read YouTube meanwhile. "annulé", which only a set that was cancelled
  while its live was being created can be: « ⚠ Le set est annulé, mais son direct est encore prévu sur YouTube :
  supprimez-le. »
- **Once it has started**, it's the set's video, and shows as one. A page that was open before shows it once it's loaded
  again.
- **With both a video and a live** (see [Broadcasts, in Video](../../server/video.md#broadcasts)), both links show, the
  live's followed by « supprimer le direct », and nothing under it.

The panel loads the title, the description, the start and the settings that the server suggests, and says when it can't,
« Le direct n'a pas pu être préparé : … ». It has:

- « Le direct sera visible sur YouTube dès sa création. Sa pochette se choisit ensuite dans YouTube Studio. »
- When some of the performers, or the takeover's collective, have no links in their profile, a warning that names them,
  e.g. « ⚠ Aucun lien sur le site pour Aurore et Haute Rive. Ajoutez-les à leur profil, puis rouvrez ce formulaire. »,
  or « à son profil » for a single one. Residents can't change profiles, so for them, it ends with « Demandez à l'équipe
  de les ajouter à leur profil, puis rouvrez ce formulaire. »
- « Titre », on one line, which gets the focus once it's there, « Début prévu », a date and a time, and « Description »,
  all filled in, which can be changed. They're checked as the admin forms are (see [Forms](layout.md#forms)): « Indiquez
  un titre. », « Le titre dépasse 100 caractères. », « La description dépasse 5000 caractères. » and « YouTube n'accepte
  ni « < » ni « > ». » « Début prévu » is read and checked as a session's start is (see [Times, in
  Sessions](sessions.md#times)), but for the years it can be in, which only the server checks. Under it, « C'est l'heure
  annoncée sur YouTube. Le direct commencera dès que le stream sera lancé. »
- « Réglages » (see [Settings, in Video](../../server/video.md#settings)), e.g. « Latence normale, DVR activé », folded
  behind "modifier" like a set's genres (see [A set's form, in Sessions](sessions.md#a-sets-form)), which gives the
  focus to the latency that's picked. Unfolded, it has « Latence », « normale », « faible » or « ultra-faible », as
  YouTube names them, with « Une latence plus faible réduit le délai, mais le direct risque plus de s'interrompre chez
  ceux qui le regardent. », and a checkbox, « Retour en arrière pendant le direct (DVR) ».
- « créer le direct », which creates it, without confirming, then closes the panel, shows the live, and gives the focus to
  its link, and "annuler", which closes the panel, and gives the focus back to « créer le direct ».

While it's being created, which can take half a minute, nothing else on the page can be changed, "déplacer" and
"modifier" included.

When it fails, whatever the reason, the page loads the set again first, since the live can have been created all the
same, e.g. by a first request whose answer was lost:

- **The set then has a live, or a video:** the panel closes, and the page shows it as if it had just been created. It
  also says why under it when there can be another live on YouTube: after an error of the server's own (a 5xx), unless
  it's about that same live, or, without an answer, when the set has a video. Without an answer, a live is taken for the
  one that was being created.
- **It has neither:** the panel stays open, with what was typed, and says why.

What it says is « Le direct n'a pas pu être créé : … ». Unless it's sure that nothing was created (see
[`POST /api/admin/sets/:id/youtube-broadcast`](../../server/video.md#post-apiadminsetsidyoutube-broadcast)), it adds
« Il a peut-être été créé quand même : attendez une minute, puis rechargez la page. S'il n'y est toujours pas, mais
qu'il est dans YouTube Studio, supprimez-le là-bas avant de réessayer. » When the server says that the live was created,
but not saved, it's instead, linking to it, « Le direct a été créé sur YouTube, mais n'a pas pu être enregistré dans le
set : … S'il n'est pas dans le set une fois la page rechargée, supprimez-le dans YouTube Studio. »

« supprimer le direct » deletes the live that the page shows, on YouTube too, after confirming, « Supprimer
définitivement ce direct de YouTube ? » The focus then goes to « créer le direct ». When that fails, the page loads the
set again:

- **It still has that live**, e.g. because it has started: the page says why under it, « Le direct n'a pas pu être
  supprimé : … ».
- **It has another live, or a video**, which that live can have become: the page shows it, with the focus on its link,
  and says « Le direct n'a pas été supprimé : le set avait changé. La page est maintenant à jour. »
- **It has neither:** the live is gone, as if there had been an answer.

## Going through the list

Above a set's title, "← sets" leads back to the list, and « ← précédente » and « suivante → » go through it (see
[Going through a list](layout.md#going-through-a-list)). When the list of sets can't be loaded, the page says so in
place of « précédente » and « suivante ».

## Endpoints

- `GET /api/admin/sets`, for the list, and on a set's page, for « précédente » and « suivante », and
  `PUT /api/admin/sets/:id/status`, to change a set's status from the list.
- `GET /api/admin/sets/:id`, `PUT /api/admin/sets/:id/status`, `PUT /api/admin/sets/:id/staff-pick`,
  `PUT /api/admin/sets/:id/unlisted`, `PATCH /api/admin/sets/:id` and `DELETE /api/admin/sets/:id`, for a set's page.
- `GET /api/admin/sessions`, in the panel that moves the set to another session, each time it opens, and
  `PUT /api/admin/sets/:id/session`, to move it.
- `GET /api/admin/sets/:id/youtube-broadcast/draft`, each time the panel that creates its live opens,
  `POST /api/admin/sets/:id/youtube-broadcast`, to create it, then `GET /api/admin/sets/:id` when that fails, and
  `DELETE /api/admin/sets/:id/youtube-broadcast/:broadcastId`, for « supprimer le direct », then
  `GET /api/admin/sets/:id` when that fails.
- `GET /api/admin/artists`, `GET /api/admin/applications`, `GET /api/admin/radio/soundcloud-tracks` and
  `GET /api/admin/video/youtube-videos`, in the set's form, and `GET /api/admin/collectives/:id`, for a takeover's set,
  each time the form opens, as on a session's page (see [Endpoints, in Sessions](sessions.md#endpoints)).
