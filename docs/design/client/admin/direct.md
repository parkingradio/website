# En direct

At `/admin/direct`: whether Parking Radio's YouTube channel is live, as the server detects it, and its scheduled lives
(see [Lives](../../server/video.md#lives)), so that the team can check that it does. The site plays the live while it
lasts (see [The live, in Radio](../../server/radio.md#the-live)). It's for staff and admins (see [Admin](layout.md)).

Until the YouTube credentials have been entered, a line at the top says that lives can't be detected until then, and
that they're entered in [Configuration](configuration.md), linking to it for admins, who see it (see
[Admin](layout.md)).

While the channel is live, the page says so, and since when, « La chaîne est en direct depuis le <date et heure>. »,
then gives the live's title on YouTube, which links to its page there (`https://www.youtube.com/watch?v=<id>`), and
shows its video under it, as wide as the section, muted, and only playing once it's clicked. Otherwise, it says that no
live is detected: « Aucun direct détecté. ». When the last read of YouTube failed, it says why, and that what was read
before is shown, except a live once a read has failed 5 minutes or more after the last one that succeeded (see
[Reading YouTube](../../server/video.md#reading-youtube)).

Under that, while there are scheduled lives, « Prochains directs » lists them, the soonest first, each with the day and
time it's scheduled to start, and its title, which links to its page on YouTube, without showing its video. While there
are none, the page says nothing of them.

The page asks the server again 30 seconds after each answer, so that a live shows up, or goes away, without loading the
page again. The live's video isn't loaded again while it's the same live, so that watching it goes on. When asking
fails, the page keeps what it shows, and says why under it, until an answer comes; when the first time fails, it only
says why.

## Endpoints

- `GET /api/admin/video/live`, for the live, the scheduled lives, whether the credentials have been entered, and why the
  last read failed.
