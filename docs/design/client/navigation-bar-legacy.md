# Navigation bar (legacy)

The version of the [navigation bar](architecture.md#navigation-bar) shown while the `nouveau-menu` feature flag is off
(see [Features](../server/features.md)). Until it knows whether the flag is on, the bar is empty (see
[Navigation bar](architecture.md#navigation-bar)). What the navigation bar says there of both versions applies to this
one too, e.g. staying at the top of the screen. It links to the same pages, except [À propos](a-propos.md), which it has
no room for.

The logo, the spinning P, is on the left, and leads to the main page. The links are on the right, in this order:
"parking.radio" (the main page), "programmation", "archives", "synth meetups", "appliquer", "contribuer" and "merch",
which has no arrow. The current page's link is white on black. Outside production, the environment's stamp is over the
logo's lower right corner (see [Environment](architecture.md#environment)).

On narrow screens, the navigation links move into a drawer that slides in from the left, opened by a menu button to the
left of the logo, and dims the rest of the screen, the player's bar and the floating picture included. The same button
closes it, as do following a link, clicking or tapping outside the drawer, and Escape, which works wherever the
keyboard's focus is, and moves it to the button. When what's in the drawer is taller than the screen, it scrolls on its
own, from its top each time it's opened, under the button, which stays in place. Scrolling in the drawer, by touch or
with the wheel, doesn't scroll the page behind it. Pages can add to the drawer, above its links, e.g. the admin pages
their menu (see [Admin](admin/layout.md)).
