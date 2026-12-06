# Équipe

At `/admin/equipe`: manages the team, who can access the admin pages (see [The team](../../server/team.md)). It's for
admins (see [Admin](layout.md)).

- "Ajouter un membre": emails an invite to a given address, with a role (see [Roles](../../server/team.md#roles)),
  picked with radio buttons, « résident », « staff » and « admin », in that order, none of which is picked at first, so
  that no one is made an admin by mistake. It checks the address as the server does first (see
  [`POST /api/admin/invite`](../../server/team.md#post-apiadmininvite)): when it isn't an email address, even when it's
  blank, nothing is sent, and "Adresse e-mail invalide." shows under the field, in place of what the previous invite
  said, until the field changes. Likewise, when no role is picked, « Choisissez un rôle. » shows under the roles, until
  one is. Once an invite is sent, the field is emptied, and no role is picked anymore.
- "Membres de l'équipe": lists the team by email, each with their role, « admin », « staff » or « résident », their
  status ("actif", "invitation envoyée" with when it expires, or "invitation expirée") and when they were added and by
  whom, and "(vous)" next to the logged-in team member. Another team member's role is a dropdown like an application's
  status in the list of [Candidatures](candidatures.md), which changes it as soon as another role is picked (see
  [`PUT /api/admin/team-members/:id/role`](../../server/team.md#put-apiadminteam-membersidrole)). Making a team member
  who accepted their invite a resident first asks to confirm « <email> deviendra résident : ses applications connectées,
  comme Claude, seront déconnectées. », since residents can't keep them (see [Scopes](../../server/oauth.md#scopes)).
  The logged-in team member's own role is only written out, since it can't be changed. When changing a role fails, the
  row says why, and shows the role they still have. "révoquer" revokes another team member after confirming, which ends
  their logged-in sessions and connections, makes the links to their calendars stop working (see
  [The team's calendars](../../server/team-calendars.md#the-token)), and leaves the sessions they're responsible for
  without a "Responsable" (see [Assignees](../../server/sessions.md#assignees)), or cancels their invite if they haven't
  accepted it. Those who haven't can be invited again with "renvoyer", with their role.

## Accepting an invite

The invite links to `/accept-invite`, where the new team member chooses their password, typing it twice. As it opens,
the page looks the invite up (see [`GET /api/auth/invite`](../../server/team.md#get-apiauthinvite)), and only shows its
title until it knows. While the invite can be used, the page names the address above the form: « Ce mot de passe vous
connectera en tant que <email>. », and gives it to password managers as the account the password is for. The password
is checked as the server does (see [`POST /api/auth/accept-invite`](../../server/team.md#post-apiauthaccept-invite)),
and the second field has to match it, as the admin pages' forms check theirs (see [Forms](layout.md#forms)): under the
first, « Choisissez un mot de passe. » or « Le mot de passe doit contenir au moins 8 caractères. », and under the
second, « Confirmez le mot de passe. » or « Les mots de passe ne correspondent pas. ». Saving the password logs out
whoever was logged in in that browser, and the page then leads to the login form at `/admin`, which says that it was
saved, with the address in its « Courriel » (see [Admin](layout.md)). When someone is logged in, the page says so above
the form: "Ce navigateur est connecté en tant que <email>. Enregistrer ce mot de passe le déconnectera."; while it can't
tell, it says nothing.

When the link has no token, which the page tells without asking the server, or when the server says that the invite
can't be used (`invalidInvite`, see [Invites](../../server/team.md#invites)), as the page opens or once the form is
sent, e.g. when the invite was used or expired meanwhile, the page shows under its title, in place of the form, « Ce lien
d'invitation n'est pas valide, ou ne l'est plus. Demandez une nouvelle invitation à un admin. », and « Si vous avez déjà
choisi votre mot de passe, connectez-vous. », where « connectez-vous » leads to the login form at `/admin`; when it
replaces the form that was sent, the message gets the focus. When the invite can't be looked up for another reason,
e.g. the network fails, the page shows no form either, and says so in its place: « L'invitation n'a pas pu être
vérifiée : <error>. Rechargez la page pour réessayer. » The server's other errors, once the form is sent, show under the
form as it gives them, in English, like on the admin pages. The link `tools/create-admin` gives also leads to
`/accept-invite` (see [Roles](../../server/team.md#roles)). The page is outside `/admin`, and doesn't require being
logged in.

## Endpoints

- `GET /api/admin/team-members`, for the list.
- `POST /api/admin/invite`, for "Ajouter un membre" and "renvoyer".
- `PUT /api/admin/team-members/:id/role`, to change a team member's role.
- `DELETE /api/admin/team-members/:id`, for "révoquer".
- `GET /api/admin/me`, on `/accept-invite`, to say who's logged in.
- `GET /api/auth/invite`, on `/accept-invite`, for the address the invite is for, and whether it can be used.
- `POST /api/auth/accept-invite`, from `/accept-invite`.
