# Équipe

At `/admin/equipe`: manages the team, who can access the admin pages (see [The team](../../server/team.md)). It's for
admins (see [Admin](layout.md)).

- "Ajouter un membre": emails an invite to a given address, with the admin role (see
  [Roles](../../server/team.md#roles)). It checks the address as the server does first (see
  [`POST /api/admin/invite`](../../server/team.md#post-apiadmininvite)): when it isn't an email address, even
  when it's blank, nothing is sent, and "Adresse e-mail invalide." shows under the field, in place of what the previous
  invite said, until the field changes.
- "Membres de l'équipe": lists the team by email, each with their status ("actif", "invitation envoyée" with when it
  expires, or "invitation expirée") and when they were added and by whom, and "(vous)" next to the logged-in team
  member. "révoquer" revokes another team member after confirming, which ends their logged-in sessions and
  connections, makes the links to their calendars stop working (see
  [The team's calendars](../../server/team-calendars.md#the-token)), and leaves the sessions they're responsible for
  without a "Responsable" (see [Assignees](../../server/sessions.md#assignees)), or cancels their invite if they haven't
  accepted it. Those who haven't can be invited again with "renvoyer", with their role.

## Accepting an invite

The invite links to `/accept-invite`, where the new team member chooses their password (see
[`POST /api/auth/accept-invite`](../../server/team.md#post-apiauthaccept-invite) for what it has to be), typing it
twice. Saving it logs out whoever was logged in in that browser, and the page then leads to the login form at `/admin`,
which says that it was saved. When someone is logged in, the page says so above the form: "Ce navigateur est connecté en
tant que <email>. Enregistrer ce mot de passe le déconnectera."; while it can't tell, it says nothing. The link `tools/create-admin` gives also leads
to `/accept-invite` (see [Roles](../../server/team.md#roles)). The page is outside `/admin`, and doesn't require being
logged in.

## Endpoints

- `GET /api/admin/team-members`, for the list.
- `POST /api/admin/invite`, for "Ajouter un membre" and "renvoyer".
- `DELETE /api/admin/team-members/:id`, for "révoquer".
- `GET /api/admin/me`, on `/accept-invite`, to say who's logged in.
- `POST /api/auth/accept-invite`, from `/accept-invite`.
