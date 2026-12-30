# En direct

At `/admin/direct`: whether Parking Radio's YouTube channel is live, as the server detects it, and its scheduled lives
(see [Lives](../../server/video.md#lives)), so that the team can check that it does, and the relay of its chat, which
the team connects and disconnects. The site plays the live while it lasts (see
[The live, in Radio](../../server/radio.md#the-live)). It's for staff and admins (see [Admin](layout.md)).

Until the YouTube channel is connected, a line at the top says that lives can't be detected until then, and that it's
connected in [Configuration](configuration.md), linking to it for admins (see [Admin](layout.md)).

While the channel is live, the page says so, and since when, « La chaîne est en direct depuis le <date et heure>. »,
then gives the live's title on YouTube, which links to its page there (`https://www.youtube.com/watch?v=<id>`), and
shows its video under it, as wide as the section, muted, and only playing once it's clicked. Otherwise, it says that no
live is detected: « Aucun direct détecté. ». When the last read of YouTube failed, it says why, and that what was read
before is shown, except a live once a read has failed 5 minutes or more after the last one that succeeded (see
[Reading YouTube](../../server/video.md#reading-youtube)).

Under that is the relay (see [Relais du chat](#relais-du-chat)), then, while there are scheduled lives,
« Prochains directs » lists them, the soonest first, each with the day and time it's scheduled to start, and its title,
which links to its page on YouTube, without showing its video. While there are none, the page says nothing of them.

The page asks the server again 30 seconds after each answer, so that a live shows up, or goes away, without loading the
page again. The live's video isn't loaded again while it's the same live, so that watching it goes on. When asking
fails, the page keeps what it shows, and says why under it, until an answer comes; when the first time fails, it only
says why.

## Relais du chat

The relay copies the messages of the live's chat to #chat, on Discord, and those of #chat to the live's chat, which the
page says (see [The relay, in Chat](../../server/chat.md#the-relay)). Next to the title, a chip says what it's doing,
with a sentence under them when there's something to explain:

| Chip | Color | Sentence |
|---|---|---|
| « déconnecté » | grey | |
| « en attente » | white, with a black outline | « Il copiera les messages dès le prochain direct. » |
| « actif » | green | |
| « actif en partie » | the brown of [warnings](layout.md#warnings) | That only YouTube's messages are copied for now, since too little is left of YouTube's quota for the day to write those of #chat there |
| « en pause » | the brown of [warnings](layout.md#warnings) | That almost none of YouTube's quota is left for the day, that it resumes on its own, when that is at the latest, and that the messages written until then won't be copied |
| « en erreur » | red | That it doesn't copy every message, since one way can still work, and tries again on its own, and why, as an error |

The chip is rounded, unlike the buttons, since it can't be clicked. Screen readers read it as a sentence, e.g. « Le
relais est en attente », and announce it when it changes, but not each time the page asks again.

A button connects the relay, « connecter le relais », or disconnects it, « déconnecter le relais », without asking to
confirm, and can't be used for a moment while that's saved, which takes longer when connecting, since the server checks
the Discord bot first. When it fails, the page says why under the button. Under that, it says which team member last
connected or disconnected it, and when, e.g. « Connecté par <email> le <date et heure>. », once one has.

The page asks for all this again 30 seconds after each answer, like the lives, but apart from them, and once the relay
is connected or disconnected. When asking fails, it keeps what it shows, and says why under it. Until an answer comes,
there's no chip and no button.

## Endpoints

- `GET /api/admin/video/live`, for the live, the scheduled lives, whether the channel is connected, and why the
  last read failed.
- `GET /api/admin/chat/relay` and `PUT /api/admin/chat/relay`, for the relay.
