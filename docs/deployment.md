# Deployment

The production stack is a single EC2 host running Docker Compose (the app + Nginx), talking to a Postgres
instance on RDS. DNS and TLS termination are handled by Cloudflare; the Nginx origin holds a Cloudflare
Origin CA certificate so traffic between Cloudflare and the origin is encrypted too. Everything is
provisioned with Terraform, split into two modules under `deployment/`:

- `deployment/bootstrap`: creates the S3 bucket that `deployment/main` uses as its remote state backend,
  the IAM role the GitHub Actions workflows use to authenticate to AWS, and the one each environment's EC2 instance
  has. It's applied by hand, whenever it changes. Deploys can't write to IAM, so roles and their permissions are only
  changed there.
- `deployment/main`: the actual stack configuring networking, RDS, the EC2 instance, and the Cloudflare DNS
  record + Origin CA certificate.

## One-time bootstrap

### Account prerequisites

A few account-wide singletons, not tied to this project, must be created by hand before the bootstrap:

```sh
export AWS_PROFILE=your-aws-profile

# The GitHub Actions OIDC provider, which the deployment role is assumed through. AWS allows only one
# per URL per AWS account.
aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
                                        --client-id-list sts.amazonaws.com

# The AWS managed KMS keys for RDS and Secrets Manager, used by the deployment role. Describing
# their alias creates them.
aws kms describe-key --region us-east-1 --key-id alias/aws/rds
aws kms describe-key --region us-east-1 --key-id alias/aws/secretsmanager
```

If the account already has the OIDC provider, e.g. for another project, creating it fails harmlessly. Describing the
KMS keys is harmless to repeat.

### Bootstrapping

The `bootstrap` module keeps its state in the S3 bucket that it creates, so the very first apply on a
new AWS account has to start from local state, which is then moved into the bucket:

```sh
export AWS_PROFILE=your-aws-profile

# The state bucket doesn't exist yet, so temporarily override the backend to use local state.
cat > deployment/bootstrap/backend_override.tf <<'EOF'
terraform {
  backend "local" {}
}
EOF
terraform -chdir=deployment/bootstrap init
terraform -chdir=deployment/bootstrap apply

# Once the apply has succeeded and the bucket exists, move the state into it.
rm deployment/bootstrap/backend_override.tf
terraform -chdir=deployment/bootstrap init -migrate-state
```

From then on, `bootstrap` is used like any other module (`init`, then `apply`) from any machine with credentials for
the account. Apply it from an up-to-date `main`, before deploying what needs its changes: it changes the running
instances' permissions at once, production's included.

Then configure the GitHub repository once. Each deployment has a GitHub environment, `test` and `production`, with:

- Secret `AWS_DEPLOY_ROLE_ARN`: the role the workflows assume through the OIDC provider, output by the bootstrap,
  the same for every environment. It isn't a credential, but as a secret, GitHub masks it in the workflows' logs, which
  are public, along with the AWS account's id it contains.
- Secret `CLOUDFLARE_API_TOKEN`: an API token for the account under which the domain name is configured, with
  `Zone:DNS:Edit`, `Zone:SSL and Certificates:Edit`, `Zone:Single Redirect:Edit` and `Zone:Zone Settings:Edit`, scoped
  to the domain name's zone, and `Account:Turnstile:Edit`, scoped to the account (Turnstile widgets are an
  account-level concept in Cloudflare). The deployment at the zone apex also sets the zone's Browser Cache TTL to
  *Respect existing headers*, which applies to every proxied name in the zone.
- Variables `DOMAIN` and `CLOUDFLARE_ZONE_ID`: the domain name in use and its Cloudflare zone ID. The domain must be the
  environment's in `deployment/bootstrap/variables.tf` too, or the server can't send emails.
- Secret `ALERT_EMAILS`, optional: the comma-separated email addresses the alarms notify (see [Alerts](#alerts)), as a
  secret so that the workflows' logs mask them.

## Building and pushing the app image

The `test.yml` workflow builds the image on every PR and push to `main`. On pushes to `main`, once the tests pass (all
but the browser tests in WebKit, which it doesn't wait for), it pushes the image to `ghcr.io/parkingradio/website`,
tagged with the commit's short SHA. The EC2 instance pulls it without credentials, so that package must be public.

## Deploying the web app

Deploying is done manually by triggering the `deploy.yml` GitHub workflow. Select the environment and the
web app image to use, then launch the workflow, which will run `terraform apply` in `deployment/main`
against that environment's state with that tag. Since the image may be pushed before, or despite, the browser tests in
WebKit, check the commit's `e2e-webkit` result in its `test.yml` run before deploying it.

The server is told which deployment it is, as `ENVIRONMENT`: the workspace's name, e.g. `test` or `production` (see
what it changes in [MCP server](design/server/mcp.md#the-endpoint),
[Environment](design/client/architecture.md#environment) and "Stand-ins" in
[Conventions](design/server/README.md#conventions)).

Alternatively, deployment can be triggered locally without going through the workflow. Note the workspace
selection.

```sh
export AWS_PROFILE=your-aws-profile
terraform -chdir=deployment/main init -lockfile=readonly
terraform -chdir=deployment/main workspace select -or-create test
terraform -chdir=deployment/main apply -var="app_image_tag=..."          \
                                       -var="cloudflare_api_token=..."   \
                                       -var="cloudflare_zone_id=..."     \
                                       -var="domain=parking.example.com"
```

This needs bash, the AWS CLI v2, and credentials that can send SSM commands to the instances, for the handover.

## How a deploy hands over

A deploy that replaces the instance (e.g. for a new image, or new secrets) prepares the new instance while the old one
still serves, so that the site is only down for a few seconds:

1. The new instance boots, in a zone AWS chooses. Its user_data installs Docker, pulls the images and creates the
   containers, but doesn't start them. If AWS has no capacity for the instance's type, the deploy fails within a few
   minutes instead, before anything is handed over, and the site stays up: deploy again later.
2. `terraform_data.handover` runs `deployment/scripts/handover.sh` where Terraform runs, which, through SSM:
   - waits for the new instance's user_data to be done;
   - stops the Docker Compose stack on the environment's old instances (the other running instances named exactly
     `parking-radio-<environment>`), the one holding the Elastic IP last. Cloudflare then shows its error page;
   - starts the stack on the new instance, whose server migrates the database, and waits up to 5 minutes for its
     `/healthz`, or until Docker has restarted the server 3 times.
3. Terraform moves the Elastic IP to the new instance, then destroys the old one.

Two servers never work on the database at once, and the site is down from when the old stack stops until the Elastic
IP has moved: about 15 s. Two instances run for most of the deploy, so `tools/create-admin` refuses meanwhile.

Don't cancel a deploy while it hands over: Terraform kills the script outright, so it can't roll back, and the site
can be left down (see [Recovering from an interrupted handover](#recovering-from-an-interrupted-handover)).

### When the handover fails

The deploy fails, in one of three ways. In the first two, the next deploy starts over with a new instance.

- **Before the script stops the stack holding the Elastic IP**, e.g. because the new instance's user_data couldn't
  pull the image: it terminates the new instance, and the site stays up. An old instance that SSM can't reach, e.g. a
  stray `parking-radio-<environment>` instance, fails every deploy this way until it's terminated.
- **From then on**, e.g. because a migration failed, so the new server kept exiting: it terminates the new instance
  and, once it's gone, starts the stack again on the instance holding the Elastic IP. The site is back on the previous
  image within about a minute, or within about 6 minutes for a new server that runs but whose `/healthz` never
  answers. Since the deploys' logs are public, the new server's log isn't printed: the script prints
  the command that fetches it from SSM, which works even once the instance is gone.
- **Interrupted**: the deploy was cancelled or died during the handover, or failed after it (e.g. while moving the
  Elastic IP), or the rollback couldn't terminate the new instance or start the stack again, as the error says. The
  site may be down until it's recovered, below.

### Recovering from an interrupted handover

Deploy the same image again, after `terraform force-unlock <lock id>` if the state is still locked, with the lock's
ID from the error: the apply picks up where it stopped, and runs the handover again if it didn't finish. Then
terminate any running `parking-radio-<environment>` instance other than the one that
`terraform -chdir=deployment/main state show aws_instance.app` shows, in the environment's workspace.

Only if deploying isn't possible, bring the site back by hand, through SSM (see
[On the instance](#on-the-instance)): run `cd /opt/app && docker compose stop` on every running instance of the
environment but the one holding the Elastic IP, then `cd /opt/app && docker compose start` on that one.

## Logs

The server's and nginx's logs are kept in CloudWatch Logs, across deploys, in a log group of each environment:

- `parking-radio-<environment>-server`: the server's log, kept 90 days.
- `parking-radio-<environment>-nginx`: nginx's, with visitors' addresses, kept 30 days.

Each instance writes to a stream named after its ID: the current one holds the Elastic IP. Lines Docker couldn't send,
e.g. while CloudWatch was unreachable, are missing.

```sh
export AWS_PROFILE=your-aws-profile
aws logs tail parking-radio-production-server --region us-east-1 --since 1h --follow
```

### On the instance

The instance also keeps the server's recent lines, but not nginx's. It's only reachable through SSM, the way
`tools/create-admin` reaches it:

```sh
export AWS_PROFILE=your-aws-profile
instance=$(aws ec2 describe-addresses --region us-east-1 --output text --query 'Addresses[0].InstanceId' \
             --filters Name=tag:Name,Values=parking-radio-production)
command=$(aws ssm send-command --region us-east-1 --output text --query Command.CommandId --instance-ids "$instance" \
            --document-name AWS-RunShellScript \
            --parameters '{"commands":["cd /opt/app && docker compose logs --tail 50 app"]}')
aws ssm wait command-executed --region us-east-1 --command-id "$command" --instance-id "$instance"
aws ssm get-command-invocation --region us-east-1 --output text --query StandardOutputContent \
                               --command-id "$command" --instance-id "$instance"
```

## Alerts

Each environment has CloudWatch alarms, `parking-radio-<environment>-<alarm>`, seen in the CloudWatch console:

- `site-down`: `https://<domain>/healthz` has failed for 2 minutes, as Route 53 checks it from outside.
- `errors`: the server logged an error, other than SoundCloud's below, or nginx couldn't reach it (502 or 504).
- `soundcloud`: SoundCloud failed to give a track's stream, e.g. past its daily limit. The line's `error` says why, and
  for a 429, `rateLimit` says which limit was reached, and until when, if SoundCloud does.
- `youtube`: the server has failed to read YouTube for 10 minutes, e.g. because it can't be reached, or because the
  channel's Google login doesn't work anymore. The latter also sets off `errors`, as soon as it's found.
- `youtube-quota-low`: little is left of YouTube's daily quota for the chat's relay, which doesn't copy #chat to the
  live's chat anymore, and may pause altogether, or already have (see [The quota](design/server/video.md#the-quota)).
- `youtube-quota-used-up`: YouTube's daily quota is used up, so the server can't use YouTube's API until it's renewed,
  usually at 3:00 in Québec. It goes off at the first read of the lives that fails for that, rather than `youtube`.

An alarm notifies when it goes into alarm, and `site-down` also when it's back to OK. The others then stay in alarm for
a while after the last line, without notifying again: about 6 hours for the quota's, so that they usually notify once a
day. They notify the SNS topic `parking-radio-<environment>-alerts`, which emails the addresses in `ALERT_EMAILS`, if
any. AWS asks each address to confirm, and again whenever the topic is created anew.

## Database migrations

The server migrates the database when it starts, before it serves anything: it applies the migrations of
`server/drizzle` that the database doesn't have yet, all of them in a single transaction. If one fails, none of them is
applied, and the server exits, with the error in its log. Docker restarts it, and it fails the same way, so the
handover rolls back to the previous image once it has been restarted 3 times. That image still works (see
[When the handover fails](#when-the-handover-fails)), and the cause can be fixed before deploying again.

Once a migration has succeeded, though, an older image may not work with the database anymore: its server finds no
migration to apply, but its queries can need what the migration removed. For instance, after `0004_collectives`, which
removes artists' `kind` and `members`, every query an older server makes on artists fails. That's also the case when a
handover rolls back, or the site is brought back by hand, after the new server migrated the database. A problem found
after such a migration is fixed forward, with a new image.

As a last resort, the database can be restored to any second within the last 7 days. This creates a new database
instance outside Terraform, which has to be swapped in by hand, and loses what was written since. To undo migrations,
restore it to the time on the `starting the stack and waiting for /healthz` line of the earliest handover that started a
server with them, and not a second later, since the log's times are rounded down. An image from before the migrations
has to be deployed too: a newer server applies them again.

```sh
export AWS_PROFILE=your-aws-profile
aws rds restore-db-instance-to-point-in-time --region us-east-1 --restore-time <time>                      \
                                             --source-db-instance-identifier parking-radio-production          \
                                             --target-db-instance-identifier parking-radio-production-restored \
                                             --db-subnet-group-name parking-radio-production --no-publicly-accessible
```

The restored database has no secret until `aws rds modify-db-instance --manage-master-user-password` creates one, which
the server can only read if the database is named `parking-radio-<environment>` or
`parking-radio-<environment>-restored`.

## Creating admins

A new deployment has no one on its team. Once it's deployed, create the first admin with `tools/create-admin`, which
prints a link where they choose their password:

```sh
export AWS_PROFILE=your-aws-profile
tools/create-admin you@example.com --environment test
```

They can then invite the others from the admin pages. The link lasts 24 hours and can be used once. Nothing is
emailed, so this works before email is set up. This also regains access to the admin pages after being locked out (e.g.
forgetting your password): for someone already on the team, the link resets their password, and their role stays as it
is.

## Tearing down a deployment

The `teardown.yml` workflow destroys everything Terraform manages in an environment, including the buckets, the
database, the logs, the alarms and the DNS entries. In practice this is for cleaning up the `test` environment after a
round of testing. It can take a while, since Terraform waits for the CloudFront distribution's deletion to propagate.

A running `parking-radio-<environment>` instance that Terraform doesn't know of, e.g. one left by an interrupted
deploy, keeps the environment's security group in use, so the teardown fails to delete it: terminate the instance
first.

The workflow doesn't allow tearing down `production`, which should only be done by hand, by someone who knows exactly
what they are doing: turn off the database's deletion protection, empty the assets and private buckets, and run
`terraform destroy`.

## Static assets

Assets are served at `assets.<domain>` from a CloudFront distribution in front of a private S3 bucket (see "Assets" in
the [README](../README.md) for managing them). The apply that creates the certificate for that name blocks while ACM
validates it through a DNS record in Cloudflare, usually for a couple of minutes.

The bucket keeps each asset's previous version, so one removed or overwritten by mistake can be restored.

## Private files

Each deployment gets a private S3 bucket for the files only the app reads and writes, as opposed to the public
assets. The bucket is versioned and keeps the previous versions of files for as long as the database's backups
are kept.

Photos and flyers are kept there with their sizes (see [Sizes](design/server/images.md#sizes)). Whenever the server
starts, it makes, in the background, the sizes that the photos and flyers it keeps don't have, e.g. the first time an
image with new sizes is deployed: until it's done, pages show those as missing images. Its log (see
[Logs](#logs)) says:

- When it starts, `Making the missing sizes of photos and flyers`, and when it's done, `Made the missing sizes of photos
  and flyers`, with how many it made, and how many it couldn't, or `Stopped making the missing sizes of photos and
  flyers` when the server stops first. It goes on the next time the server starts.
- `Failed to make the missing sizes of photos and flyers` when it couldn't go through them at all, e.g. because the
  database couldn't list them. It's tried again the next time the server starts.
- For each photo or flyer that it couldn't make the sizes of, what it's of (`of`, e.g. `artist`, and `id`), and its
  `key`, with one of these messages:
  - `Can't make the sizes of a photo or flyer: it can't be read`. It has no sizes until it's replaced on the admin
    pages, which still have it as it was sent. It's logged again every time the server starts.
  - `A photo or flyer whose sizes were missing is missing too, e.g. because it was deleted or replaced meanwhile`.
    Unless it was, it's lost from the bucket: the public endpoints, which only ever read sizes, can't tell, so this is
    where it shows.
  - `Failed to make the sizes of a photo or flyer`, for any other reason, e.g. the bucket's. It's tried again the next
    time the server starts.

## Discord

The server reaches Parking Radio's Discord server through a Discord bot of its own (see
[Chat](design/server/chat.md)), whose token and channel are entered on the admin pages (see
[Configuration](design/client/admin/configuration.md#chat)). Each deployment has its own bot, and test deployments
reach a channel of their own, e.g. on a test server, rather than Parking Radio's #chat. Home and "En direct", on
the admin pages, show that channel too, through WidgetBot (see [The chat on
Home](design/server/chat.md#the-chat-on-home)). To create a bot:

1. On Discord's developer portal (`https://discord.com/developers/applications`), create an application, e.g.
   "parking.chat (test)". Under "Installation", set "Install Link" to "None". Under "Bot", turn off "Public Bot", so
   that only its owner can add it to a server, and turn on the Message Content intent, which lets it read messages'
   text. "Reset Token" shows its token, once.
2. Under "OAuth2", generate a link with the `bot` scope and no permissions, so that the bot only gets permissions on its
   channel (step 3), not on the whole server. Open it, and add the bot to the server.
3. In the channel's permissions, give the bot "View Channel", "Send Messages", "Read Message History" and "Manage
   Webhooks", in that channel only.
4. Get the channel's id: with Discord open in a browser, it's the second number in the channel's address,
   `https://discord.com/channels/<server id>/<channel id>`. Enter it with the token on the admin pages.
5. For Home and "En direct", [add WidgetBot's own bot](https://add.widgetbot.io) to the Discord server too, unless it's
   there already. Then load Home, and check that it shows the channel: if it doesn't, check that WidgetBot's bot can see
   it.

The team then connects the relay, which copies the chat of the YouTube channel's lives to that channel, and that channel
to theirs, on the admin pages (see [En direct](design/client/admin/direct.md#relais-du-chat)).

**Never connect the relay of a test deployment, or of a development server, that's connected to the real YouTube
channel:** what's written in its test Discord channel would show in the chat of the real lives, as the channel.

parking.relay, the script on the studio's computer, and the relay must never run at the same time for the same YouTube
channel, or the same Discord channel: messages would be copied twice, on both sides, where the public sees them. So turn
parking.relay off before connecting the relay, and disconnect the relay before turning parking.relay on again.

## YouTube

The server reads Parking Radio's YouTube channel, creates sets' lives on it, and writes in the chat of its lives, with a
Google login, which an admin makes on the admin pages (see [Video](design/server/video.md) and
[Configuration](design/client/admin/configuration.md#connexion-youtube)). Production and the test deployment each have a
Google Cloud project of their own, so that neither uses the other's daily quota, and disconnecting one doesn't end the
other's access. In each project, on [Google Cloud](https://console.cloud.google.com):

1. Enable the YouTube Data API v3.
2. Configure the OAuth consent screen, with "Internal" as its audience, so that only accounts of the `parking.radio`
   organization can log in, and logins don't expire after 7 days.
3. Create an OAuth client, of type "Web application", whose "Authorized redirect URIs" are, exactly:

   | Project | Redirect URIs |
   |---|---|
   | Production | `https://parking.radio/admin/configuration/youtube` |
   | Test | `https://beta.parking.radio/admin/configuration/youtube`, and `http://localhost:5173/admin/configuration/youtube` for development |

4. Google shows a client's secret once, when it's created. Enter it with the client's ID on the admin pages of its
   deployment.

Then connect the channel, from a private window, or log out of Google afterwards, so that the browser doesn't stay
logged in to the channel's account.

## Email

The app sends emails as `noreply@<domain>` (e.g. team invites) through SES. Terraform verifies the domain as an SES
identity, with its DKIM records in Cloudflare, and lets the app's instance send as that one address only. The domain's
MX, SPF and DMARC records, if any, are left to whoever handles its mail, so deploying doesn't conflict with an existing
mail setup.
