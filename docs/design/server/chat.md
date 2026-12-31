# Chat

The chat is the #chat channel of Parking Radio's Discord server, where its members talk. The server reaches Discord
through a bot of its own, whose token and channel are entered on the admin pages (see
[The Discord credentials](#the-discord-credentials)), to copy the chat of the YouTube channel's lives to #chat, and
#chat to theirs (see [The relay](#the-relay)). [Home](../client/home.md) shows that channel too, and so does
[En direct](../client/admin/direct.md), on the admin pages (see [The chat on Home](#the-chat-on-home)).

Creating the bot on Discord, and giving it what it needs, are in [deployment.md](../../deployment.md#discord).

In development and in tests, `CHAT_STAND_IN` has the server use a stand-in for Discord instead, so that nothing reaches
it (see "The chat" in the [README](../../../README.md#the-chat)): it accepts any credentials in the right format, keeps
what's posted, by the server or by its simulated members, in memory, and serves the page that shows the latest of it on
the site.

While both this stand-in and [YouTube's](video.md#the-login-and-its-client) are on, made-up messages keep coming in
their chats, every few seconds, in #chat all the time, and in YouTube's during simulated lives, so that the relay can
be seen copying both ways. Never while only one is on: the relay would then copy them to the real service on the other
side, e.g. to the chat of a real live, in public, as Parking Radio. `STAND_IN_MESSAGES` turns them off, as the tests
do.

## The relay

While the YouTube channel is live (see [Lives](video.md#lives)) and the relay is connected, the server copies the
messages of the live's chat to #chat, and those of #chat to the live's chat, where the public sees them as written by
the channel. Staff and admins connect and disconnect it. It's disconnected until someone first connects it, and stays as
it was after a restart. Disconnecting it takes effect within a few seconds.

**To #chat**, every message that YouTube gives a text for is copied, Super Chats and new memberships included, as
`**[YouTube] name** : text`, written by the bot, in order. Messages that the channel itself writes are too, except those
that start with `[Discord] `, which are copies of #chat. That someone was banned isn't copied. The text is copied whole,
but made safe: a masked link, i.e. `[text](address)`, shows as it's written, with its address, nobody is pinged, and
links have no preview. The name shows as it is, whatever Markdown it has.

**To the live's chat**, the messages and the replies of #chat are copied, those of bots included, e.g. WidgetBot's, which
are what visitors write on Home, as `[Discord] username : text`, written by the channel, in order. The bot's own messages
aren't, nor those of other bots that start with `**[YouTube] `: they're copies of the live's chat. Nor is what Discord
writes itself, e.g. that someone joined. The name is the username, rather than the name that Discord shows. In the text,
mentions are names, e.g. `@marc`, though a role is only `@rôle`, and a channel `#salon`, and custom emojis are `:name:`.
Links stay. A message that would be longer than YouTube's 200 characters, name included, is cut, and ends with "…",
without splitting an emoji.

So a copy is never copied again, even those that parking.relay, the script that did this before, writes.

Both ways, the text is on a single line, without the invisible characters that could disguise it. Those that emojis and
some languages' spelling need stay, e.g. those that join emojis, or that keep letters apart in Persian. Messages without
a text to show, e.g. only an image, aren't copied, nor is what's edited or deleted: a message that's deleted on one side
stays on the other.

Only what's said after the latest of these is copied:

- when the server started;
- when the relay was last connected;
- when the Discord credentials were last changed;
- when it was last paused, or for #chat, when writing in the live's chat was.

So when a live starts, what's already in its chat is copied too, up to the 75 latest messages, which is what YouTube
gives. Of #chat, only what's said since the live started, as YouTube says, and in the last 5 minutes, is copied, so that
catching up doesn't use the quota up. And when the server restarts during a live, or the relay is connected, it goes on
from then: some messages can be missed, but none is copied twice, even when a live follows another. The server only keeps
messages in memory, until they're copied, and never logs their text or their authors. It logs when it starts copying
during a live, and when it stops, with how many messages it copied each way.

The server reads the chat every 10 seconds, or as often as YouTube asks if that's less often, and less and less often as
the quota runs low, down to every minute: as often as would use what's left for the relay in 3 hours. Then, it pauses
(see [The quota](video.md#the-quota)). It doesn't read more while messages wait to be posted.

It reads #chat about every 3 seconds, which costs none of that quota, but only while messages can be written in the
live's chat: the last read of it succeeded, and enough of the quota is left. Writing costs much more of it than reading,
so as the quota runs low, writing pauses long before reading does: someone who floods #chat can't also keep YouTube's
messages from being copied.

When something fails:

- **YouTube's chat can't be read**, e.g. because YouTube can't be reached: it's read again 30 seconds later, or when it
  would have been if that's later, from where it was, with what was said meanwhile. A chat that has ended is read again
  the same way, for as long as the channel is still live, but it isn't a failure: every live ends that way. Nothing more
  is written in it until a read of it succeeds.
- **Discord can't be reached, or refuses the bot**, e.g. because it can't write in the channel anymore: the same message
  is posted again 30 seconds later, in a way that keeps Discord from having it twice, which works for a few minutes.
  When Discord refuses requests for now, it's posted again once Discord says it can be, which is only a failure when
  that's more than a minute later. Once the Discord credentials change, or the relay is connected again, what's said
  from then on is posted without waiting. Messages that aren't posted within 5 minutes of being read, however long ago
  they were written, are dropped, so that none is posted e.g. the next day, once Discord takes them again, nor twice.
  How many were is logged, as a warning.
- **Discord refuses a message**, e.g. because of a link in it: it's not copied, and the next ones are.
- **#chat can't be read**: it's read again 30 seconds later, or once Discord says it can be, from where it was.
- **A message can't be written in the live's chat**: it's not copied, since it could show there twice, except when
  YouTube surely didn't take it, for a reason that isn't the message: it refuses requests for now, or refused the access
  token, which is then replaced. The message is then written again once, and no more. Either way, the next write is 30
  seconds later. When nothing was sent, since Google gives no access token, the message waits for one.
- **YouTube refuses a message for what it is**, e.g. because it repeats another one: it's not copied, and the next ones
  are, without waiting.
- **The setting can't be read** from the database: the relay waits until it can, and goes on where it was.

Each failure is logged as a warning, only once until it's over, or until another live, except for Discord refusing the
bot, which is logged as an error, so that someone is alerted (see [Alerts](../../deployment.md#alerts)), and for messages
that are refused for what they are, which are each logged.

## The chat on Home

Home embeds a page that shows the channel entered with [the Discord credentials](#the-discord-credentials), whose
address [`GET /api/config`](README.md#get-apiconfig) gives: `https://e.widgetbot.io/channels/<server id>/<channel id>`,
WidgetBot's, where visitors read the channel and write in it. [En direct](../client/admin/direct.md) embeds the same
page, whose address it gets from [`GET /api/admin/chat/relay`](#get-apiadminchatrelay), so that it always shows the
channel that the relay copies to, even right after the credentials change. WidgetBot is another service, with a bot of
its own, which has to be on the Discord server too. With `CHAT_STAND_IN`, it's a page of the stand-in's instead, which
only shows the messages.

There's no such page until the credentials are entered, nor for those entered before the server's id was kept with them,
until they're entered again. The relay works without it.

## The Discord credentials

The bot's token, and the id of the channel it reaches, which are kept in the database rather than set when the site is
deployed, so that they can be changed without deploying it again. The token is made only of letters, digits, `.`, `_`
and `-`, as Discord's tokens are: one in any other form, e.g. with a line break pasted into it, is refused without being
sent anywhere. The token is never sent back once it's entered: it can only be replaced. It never appears in the logs, or
in any error.

The server checks them with Discord before it saves them, so that a typo, or a bot set up wrong, is caught then:

- Discord has to accept the token.
- The bot has to have the Message Content intent, which lets it read messages' text.
- The channel has to be a text channel that the bot can see.
- The bot has to have, in the channel, the View Channel and Read Message History permissions, to read its messages, Send
  Messages, to post in it, and Manage Webhooks, to post messages in it under other names than its own. Discord works
  them out from the bot's roles and the channel's permissions, and a bot with the Administrator permission has them all.

The relay doesn't need Manage Webhooks, which is for what the server doesn't do yet.

The bot's username, and the names of the channel and of its Discord server, as Discord gives them then, are kept with
them, so that the team can tell which bot and channel they are, e.g. a test deployment's rather than production's. The
check fails without them. They aren't updated when they change on Discord. The Discord server's id is kept too, for [the
page that shows the channel](#the-chat-on-home). Credentials entered before the Discord server's name was kept don't
have it until they're entered again.

## `GET /api/admin/chat/discord`

The Discord bot the server reaches the chat through, and its channel (see
[The Discord credentials](#the-discord-credentials)).

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `credentials` | object or null | The `channelId`, the bot's username, the channel's name, without `#`, and its Discord server's name (`botName`, `channelName` and `serverName`, which is null for credentials entered before it was kept), who last changed the credentials (`updatedBy`, a team member's email) and when (`updatedAt`). Null until they're entered |

## `PUT /api/admin/chat/discord`

| Request field | Type | |
|---|---|---|
| `botToken` | string | The bot's token: up to 200 letters, digits, `.`, `_` or `-`, which Discord's tokens are made of. Trimmed |
| `channelId` | string | The channel's id on Discord: up to 20 digits. Trimmed |

Checks the credentials with Discord (see [The Discord credentials](#the-discord-credentials)), and only if they pass,
saves them, and responds like `GET /api/admin/chat/discord`. Fails with 400 (either one is blank, too long or not in its
format, or the check fails, saying why, e.g. which permissions the bot doesn't have) or 503 (Discord can't be reached,
refuses requests for now, or answers something unexpected).

## `POST /api/admin/chat/discord/check`

Takes the same request as `PUT /api/admin/chat/discord`, and checks the credentials with Discord the same way, but
doesn't save them: it responds `{"ok": true}` when they pass, and fails like `PUT` otherwise. This lets credentials be
verified before they're saved.

## `GET /api/admin/chat/relay`

Whether the relay is connected, what it's doing (see [The relay](#the-relay)), and the page that shows its channel.

| Response field | Type | |
|---|---|---|
| `ok` | `true` | |
| `connected` | boolean | Whether it's connected |
| `updatedBy`, `updatedAt` | string or null | Who last connected or disconnected it (a team member's email), and when. Null until someone does |
| `state` | string | What it's doing, one of those below |
| `pausedUntil` | string or null | When it resumes at the latest, while it's paused, or null |
| `error` | string or null | Why it can't copy some messages, or any, while it's failing, or null |
| `chatAddress` | string or null | The page that shows the Discord channel, for the site to embed, as [`GET /api/config`](README.md#get-apiconfig) gives it, or null when there's none (see [The chat on Home](#the-chat-on-home)) |

| `state` | |
|---|---|
| `"disconnected"` | It's disconnected |
| `"waiting"` | It's connected, and the channel isn't live |
| `"active"` | It copies messages both ways |
| `"limited"` | It only copies the messages of the live's chat to #chat: too little is left of the quota to write in the live's chat (see [The quota](video.md#the-quota)) |
| `"paused"` | It copies nothing: too little is left of the quota, during a live (see [The quota](video.md#the-quota)) |
| `"failing"` | Messages can't be copied one way at least: the live's chat can't be read, or it has none, or #chat can't be read, or a message couldn't be written in the live's chat in the last 30 seconds, or still waits to be, or messages wait that can't be posted on Discord, even once the live has ended. Or there are no Discord credentials, even without a live. It goes on trying |

## `PUT /api/admin/chat/relay`

| Request field | Type | |
|---|---|---|
| `connected` | boolean | Whether to connect or disconnect it |

Connects or disconnects the relay, and responds like `GET /api/admin/chat/relay`. To connect it, the credentials are
first checked with Discord (see [The Discord credentials](#the-discord-credentials)), so that what's missing is known
before a live. When it already is as asked, nothing changes, `updatedBy` and `updatedAt` included, unlike what the API
does elsewhere (see [Changes, in Conventions](README.md#conventions)), since only what's said after `updatedAt` is
copied.

Fails with 400 if `connected` isn't a boolean, and when connecting it, with 409 (there are no credentials, or they don't
pass the check, saying why) or 503 (Discord can't be reached, refuses requests for now, or answers something
unexpected).
