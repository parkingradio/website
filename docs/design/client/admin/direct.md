# En direct

At `/admin/direct`: whether Parking Radio's YouTube channel is live, as the server detects it, and its scheduled lives
(see [Lives](../../server/video.md#lives)), so that the team can check that it does, and the live's chat and #chat, on
Discord, with the relay between them, which the team connects and disconnects. The site plays the live while it lasts (see
[The live, in Radio](../../server/radio.md#the-live)). It's for staff and admins (see [Admin](layout.md)).

Until the YouTube channel is connected, a line at the top says that lives can't be detected until then, and that it's
connected in [Configuration](configuration.md), linking to it for admins (see [Admin](layout.md)).

While the channel is live, the page says so, and since when, « La chaîne est en direct depuis le <date et heure>. »,
then gives the live's title on YouTube, which links to its page there (`https://www.youtube.com/watch?v=<id>`), and
shows its video under it, as wide as the section, muted, and only playing once it's clicked. Otherwise, it says that no
live is detected: « Aucun direct détecté. ». When the last read of YouTube failed, it says why, and that what was read
before is shown, except a live once a read has failed 5 minutes or more after the last one that succeeded (see
[Reading YouTube](../../server/video.md#reading-youtube)).

Under that are the chats, with their relay (see [Relais du chat](#relais-du-chat)), then, while there are scheduled lives,
« Prochains directs » lists them, the soonest first, each with the day and time it's scheduled to start, and its title,
which links to its page on YouTube, without showing its video. While there are none, the page says nothing of them.

The page asks the server again 30 seconds after each answer, so that a live shows up, or goes away, without loading the
page again. The live's video isn't loaded again while it's the same live, so that watching it goes on. When asking
fails, the page keeps what it shows, and says why under it, until an answer comes; when the first time fails, it only
says why.

## Relais du chat

The live's chat on YouTube and #chat, on Discord, side by side, each under its title, « Chat YouTube » on the left and
« #chat » on the right, in boxes as high as each other, and between them, the relay, which copies the messages of each
one to the other (see [The relay, in Chat](../../server/chat.md#the-relay)). When the section is too narrow for both,
as on phones and tablets held upright, they're one under the other, with the relay on a line between them.

**YouTube's chat** is YouTube's own page of it, embedded (see [`GET
/api/admin/video/live`](../../server/video.md#get-apiadminvideolive)). Under it, « ouvrir le chat sur YouTube ↗ » opens
it on YouTube. YouTube doesn't show it embedded on phones, so on touch screens, i.e. where the main pointer is a
finger, whatever their width, the box says « Le chat de YouTube ne peut pas s'afficher sur cet appareil. » instead, and
the link opens the live's page, which has its chat. Without a live, the box says « Le chat s'affichera ici pendant un
direct. », and during a live without a chat, « Le chat n'est pas disponible pour ce direct. », both without the link.

**#chat** always shows, live or not: it's the page that Home embeds, of the channel that the relay copies to (see [The
chat on Home, in Chat](../../server/chat.md#the-chat-on-home)), or when there's none, the same sentence as on Home (see
[The chat, in Home](../home.md#the-chat)).

Until the page knows what goes in a box, it's empty, and when the chats are one under the other, YouTube's is then as
low as with a sentence, which is all it has on phones, so that what's under it doesn't move. Neither chat is loaded
again as the page asks the server again, unless it's another live's, or another channel, so that reading it, or writing
in it, goes on.

**The relay** has a chip, which says what it's doing, with an arrow from YouTube's chat to #chat above it, and one back
under it, or on either side of it when the chats are one under the other. An arrow is black while messages are copied
that way, and grey otherwise. Both are grey when it's « en erreur », though one way can still work, since the server
doesn't say which. Under the chats, a sentence explains the chip when there's something to explain:

| Chip | Color | Black arrows | Sentence |
|---|---|---|---|
| « déconnecté » | grey | | |
| « en attente » | white, with a black outline | | « Il copiera les messages dès le prochain direct. » |
| « actif » | green | both | |
| « actif en partie » | the brown of [warnings](layout.md#warnings) | to #chat | That only YouTube's messages are copied for now, since too little is left of YouTube's quota for the day to write those of #chat there |
| « en pause » | the brown of [warnings](layout.md#warnings) | | That almost none of YouTube's quota is left for the day, that it resumes on its own, when that is at the latest, and that the messages written until then won't be copied |
| « en erreur » | red | | That it doesn't copy every message, since one way can still work, and tries again on its own, and why, as an error |

The chip is rounded, unlike the buttons, since it can't be clicked. Screen readers read it as a sentence, e.g. « Le
relais est en attente », and announce it when it changes, but not each time the page asks again. They skip the arrows,
which say nothing that the chip and the sentence don't.

Under the chip, a button connects the relay, « connecter », or disconnects it, « déconnecter », which screen readers
name « connecter le relais » and « déconnecter le relais ». It doesn't ask to confirm, and can't be used for a moment
while that's saved, which takes longer when connecting, since the server checks the Discord bot first. When it fails,
the page says why right under the chats, or when they're one under the other, right under the relay, above #chat, so
that it's in view on phones. After the sentence that explains the chip, the page says what the relay does, then which
team member last connected or disconnected it, and when, e.g. « Connecté par <email> le <date et heure>. », once one
has.

The page asks for the relay again 30 seconds after each answer, like the lives, but apart from them, and once the relay
is connected or disconnected. When asking fails, it keeps what it shows, and says why under it. Until an answer comes,
there's no chip, no arrow and no button.

## Endpoints

- `GET /api/admin/video/live`, for the live and the page of its chat, the scheduled lives, whether the channel is
  connected, and why the last read failed.
- `GET /api/admin/chat/relay` and `PUT /api/admin/chat/relay`, for the relay, and the page that shows its channel.

The live's video and its chat are loaded from `www.youtube.com`, and #chat from `e.widgetbot.io`.
