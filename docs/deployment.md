# Deployment

The production stack is a single EC2 host running Docker Compose (the app + Nginx), talking to a Postgres
instance on RDS. DNS and TLS termination are handled by Cloudflare; the Nginx origin holds a Cloudflare
Origin CA certificate so traffic between Cloudflare and the origin is encrypted too. Everything is
provisioned with Terraform, split into two modules under `deployment/`:

- `deployment/bootstrap`: creates the S3 bucket that `deployment/main` uses as its remote state backend,
  and the IAM role the `Deploy` GitHub Actions workflow uses to authenticate to AWS. This is used once on
  a new AWS deployment. Its own state is kept in the same S3 bucket, next to `main`'s.
- `deployment/main`: the actual stack configuring networking, RDS, the EC2 instance, and the Cloudflare DNS
  record + Origin CA certificate.

## One-time bootstrap

The bootstrap creates the `parking-radio-terraform-state` S3 bucket to contain the Terraform state, and
an IAM role for the deployment pipeline.

### Account prerequisites

A few things are account-wide singletons which must be created in the account before performing the
bootstrap. They are not managed by Terraform since they are not tied to this project.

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

On an account that is already used with GitHub Actions for something else, the OIDC provider already
exists, so creating it fails harmlessly and can be skipped. Describing the KMS keys is harmless to repeat.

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

After migrating, the bootstrap state is stored in S3 alongside the `main` state that will be created
on the first deployment. From then on, `bootstrap` is used like any other module (`init`, then `apply`)
from any machine with credentials for the account.

After applying, the GitHub repository needs to be configured once. We use two GitHub environments
(`test` and `production`) which allows two different deployments to coexist at once. Each deployment's GitHub
environment has:

- Secret `AWS_DEPLOY_ROLE_ARN`: This is output by Terraform when doing the one-time CI bootstrap, and is the same
  for every environment. This allows the CI deployment pipeline to perform operations in the AWS account (e.g.
  deploy EC2) based on the OIDC trust chain established by the one-time bootstrap. It isn't a credential, but it's
  a secret so that GitHub masks it in the workflows' logs, which are public, along with the AWS account's id it
  contains (see `mask-aws-account-id` in the workflows).
- Secret `CLOUDFLARE_API_TOKEN`: An API token for the account under which the domain name is configured.
  The token needs the following capabilities, scoped to the domain name zone: `Zone:DNS:Edit`,
  `Zone:SSL and Certificates:Edit`, and `Zone:Single Redirect:Edit`. It also needs `Account:Turnstile:Edit`,
  scoped to the account (Turnstile widgets are an account-level concept in Cloudflare).
- Variables `DOMAIN` and `CLOUDFLARE_ZONE_ID`: The domain name in use and the Cloudflare zone ID of that domain.
  Those are not sensitive.

## Building and pushing the app image

A workflow builds the image on all PRs and branch pushes, after running tests. On pushes to `main` (exclusively),
the built Docker image is pushed to `ghcr.io/parkingradio/website` and tagged with the commit's short SHA. The EC2
instance pulls it without credentials, so that package must be public.

## Deploying the web app

Deploying is done manually by triggering the `deploy.yml` Github workflow. Select the environment and the
web app image to use, then launch the workflow, which will run `terraform apply` in `deployment/main`
against that environment's state with that tag. The EC2 instance gets re-created automatically whenever
required, and the deploy then hands over from the old instance to the new one (see
[How a deploy hands over](#how-a-deploy-hands-over)).

The server is told which deployment it is, as `ENVIRONMENT`, the workspace's name, e.g. `test` or
`production`. The MCP server tells Claude, so that it knows whether its changes are real (see
[MCP server](design/server/mcp.md#the-endpoint)), and pages outside production say which deployment they're on (see
[Environment](design/client/architecture.md#environment)).

Alternatively, deployment can be triggered locally without going through the workflow. Note the workspace
selection.

```sh
export AWS_PROFILE=your-aws-profile
terraform -chdir=deployment/main init
terraform -chdir=deployment/main workspace select -or-create test
terraform -chdir=deployment/main apply -var="app_image_tag=..."          \
                                       -var="cloudflare_api_token=..."   \
                                       -var="cloudflare_zone_id=..."     \
                                       -var="domain=parking.example.com"
```

A local deploy hands over too, so it needs bash, the AWS CLI v2, and credentials that can send SSM commands to the
instances.

## How a deploy hands over

A deploy that replaces the instance (e.g. for a new image, or new secrets) creates the new instance while the old one
still serves, and only hands over once the new one is ready, so that the site is down for a few seconds rather than
for the whole boot:

1. The new instance boots. Its user_data installs Docker, pulls the images and creates the containers, but doesn't
   start the app.
2. `terraform_data.handover` runs `deployment/scripts/handover.sh` where Terraform runs, which, through SSM:
   - waits for the new instance's user_data to be done;
   - stops the app on the environment's old instances, i.e. the running instances named exactly
     `parking-radio-<environment>`, other than the new one. Their Nginx keeps answering, with 502s;
   - starts the app on the new instance, which migrates the database and listens, and waits until its `/healthz`
     answers, for up to 5 minutes.
3. Terraform moves the Elastic IP to the new instance, then destroys the old one.

Two servers never work on the database at once, and the site is down from when the old app stops until the Elastic
IP has moved: roughly 10–25 s. Two instances run for most of the deploy.

Don't cancel a deploy while it hands over: Terraform kills the script outright, so it can't roll back, and the site
can be left down (see [Recovering from an interrupted handover](#recovering-from-an-interrupted-handover)).

### When the handover fails

If the new instance isn't prepared, e.g. because its user_data couldn't pull the image, the script terminates it and
fails the deploy, with the end of the user_data's log. Nothing was stopped, so the site stayed up.

If stopping an old app or starting the new one fails, e.g. because a migration fails, so `/healthz` never answers, the
script rolls back: it terminates the new instance, waits until it's terminated, starts the app again on the old
instance holding the Elastic IP, and fails the deploy. The site is then back on the previous image, after up to about
7 minutes down. Only that instance's app is started again, since another old instance's may not have been running,
e.g. on one left prepared by an interrupted deploy. The new server's log isn't printed, since the deploys' logs are
public, and it can hold personal data: the script prints the IDs of the SSM command that read it and of the instance,
which fetch it, even once the instance is gone:

```sh
aws ssm get-command-invocation --region us-east-1 --output text --query StandardOutputContent \
                               --command-id <command id> --instance-id <instance id>
```

The next deploy creates a new instance and hands over to it, then destroys the old one. If the failed server migrated
the database, the old one now runs on the migrated schema, which it may not work with (see
[Database migrations](#database-migrations)).

If an old app can't be stopped because SSM can't reach its instance, e.g. a stray `parking-radio-<environment>`
instance, every deploy fails the same way until it's terminated. The error names it.

If the script can't terminate the new instance, or can't start the app again, the site stays down until it's
recovered (see [Recovering from an interrupted handover](#recovering-from-an-interrupted-handover)).

If the script fails on an unexpected error before stopping anything, e.g. a missing permission, it leaves the new
instance prepared, and running, for the next deploy to hand over to, and the site up. Until then, the environment has
two running instances, so `tools/create-admin` refuses.

If the deploy fails after the handover succeeded, e.g. while moving the Elastic IP, the new app serves, but the Elastic
IP may still be on the old instance, whose app is stopped: the site is down until it's deployed again. Deploying the
same image again moves the Elastic IP without handing over again, unless the instance gets replaced anyway (e.g. for a
newer AMI): the deploy then hands over to another new instance.

### Recovering from an interrupted handover

If a deploy is cancelled, or dies, while it hands over, or its rollback can't terminate the new instance or start the
app again, the old app may be stopped and the new one not serving. Deploy again, after `terraform force-unlock <lock
id>` if the state is still locked, with the lock's ID from the error: the handover runs again, on the new instance or on
another one, and stops the old apps that still run. Then terminate any running `parking-radio-<environment>` instance
other than the one that `terraform -chdir=deployment/main state show aws_instance.app` shows, in the environment's
workspace.

Only if deploying isn't possible, bring the site back by hand: run `cd /opt/app && docker compose stop app` on every
running instance of the environment but the one holding the Elastic IP (see
[Database migrations](#database-migrations)), then `cd /opt/app && docker compose start app` on that one. If the new
server migrated the database, the old one then runs on the migrated schema.

## Database migrations

The server migrates the database when it starts, before it serves anything: it applies the migrations of
`server/drizzle` that the database doesn't have yet, all of them in a single transaction. If one fails, none of them is
applied, and the server exits, with the error in its log. Docker then restarts it (`restart: unless-stopped`), so it
keeps trying and failing, which is harmless since every attempt is rolled back, and the deploy's handover rolls back
to the previous image, printing how to fetch the failed server's log (see
[When the handover fails](#when-the-handover-fails)). The log of the server that serves the site is on the instance
holding the Elastic IP, which is only reachable through SSM, the way `tools/create-admin` reaches it:

```sh
export AWS_PROFILE=your-aws-profile
instance=$(aws ec2 describe-addresses --output text --query 'Addresses[0].InstanceId' \
             --filters Name=tag:Name,Values=parking-radio-production)
command=$(aws ssm send-command --output text --query Command.CommandId --instance-ids "$instance" \
            --document-name AWS-RunShellScript \
            --parameters '{"commands":["cd /opt/app && docker compose logs --tail 50 app"]}')
aws ssm wait command-executed --command-id "$command" --instance-id "$instance"
aws ssm get-command-invocation --output text --query StandardOutputContent \
                               --command-id "$command" --instance-id "$instance"
```

Since nothing was applied, the previous image still works, and the cause can be fixed before deploying again.

Once a migration has succeeded, though, an older image may not work with the database anymore: its server finds no
migration to apply, but its queries can need what the migration removed. For instance, after `0004_collectives`, which
turns the artists whose `kind` was `collective` into collectives and removes `kind` and `members`, every query an older
server makes on artists fails. A problem found after such a migration is fixed forward, with a new image. Before
deploying a migration like this one, which removes something older images need, take a manual snapshot of the database,
and wait for it to be ready:

```sh
aws rds create-db-snapshot --db-instance-identifier parking-radio-production \
                           --db-snapshot-identifier parking-radio-production-before-<what>
aws rds wait db-snapshot-available --db-snapshot-identifier parking-radio-production-before-<what>
```

Restoring that snapshot, or restoring the database to a point in time within the 7 days of automated backups, is a last
resort rather than a way to roll back: either one creates a new database instance, outside Terraform, which then has to
be swapped in by hand.

## Creating admins

A new deployment has no admins. Once it's deployed, create the first one with `tools/create-admin`, which prints a link
where they choose their password:

```sh
export AWS_PROFILE=your-aws-profile
tools/create-admin you@example.com --environment test
```

That admin can then invite the others from the admin pages. The link lasts 24 hours and can be used once, and nothing is
emailed, so this works before email is set up. This can also be used to regain admin access after being locked out (e.g.
forgetting your password).

## Tearing down a deployment

The `teardown.yml` workflow destroys everything Terraform manages in an environment. Note that this includes
the assets buckets, the database, the DNS entries, etc. In practice this is for cleaning up the `test` environment
after a round of testing. Note that this can take a while since the CloudFront distribution has to be deleted and
Terraform will wait for that to propagate.

The workflow doesn't allow tearing down the `production` environment, since that should not be done regularly,
should be done by hand and by someone who knows exactly what they are doing. Tearing down production requires
manually turning off the database's deletion protection, emptying the assets and private buckets and running
`terraform destroy`.

## Static assets

Assets are served from a CloudFront distribution in front of a private S3 bucket, at `assets.<domain>`.
That name is an alias to the underlying `<id>.cloudfront.net` name assigned by AWS. The purpose of the
alias is to avoid hardcoding the CloudFront URL in the app.

The alias needs a certificate, so `terraform apply` provisions an ACM certificate and validates it with a
DNS record in Cloudflare. The apply blocks while ACM waits for that record to propagate — usually a couple
of minutes. Both that validation record and the `assets` CNAME are intentionally *not* proxied through
Cloudflare: ACM has to resolve the former directly, and there's no point putting a proxy in front of a CDN.

Note that the S3 bucket containing assets is versionned, so older versions can be retrieved if needed.

## Private files

Each deployment gets a private S3 bucket for the files only the app reads and writes, as opposed to the public
assets. The bucket is versioned and keeps the previous versions of files for as long as the database's backups
are kept.

Photos and flyers are kept there with their sizes, which the server makes when they're sent (see
[Photos](design/server/artists.md#photos)). Whenever the server starts, it makes, in the background, one photo at a
time, the sizes that the photos and flyers it keeps don't have, e.g. those sent before there were sizes, the first time
an image with them is deployed. Until it's done, pages show those photos and flyers as missing images. Its log, which is
read as in [Database migrations](#database-migrations), says:

- When it starts, `Making the missing sizes of photos and flyers`, and when it's done, `Made the missing sizes of photos
  and flyers`, with how many it made, and how many it couldn't, or `Stopped making the missing sizes of photos and
  flyers` when the server stops first. It goes on the next time the server starts.
- For each photo or flyer that it couldn't make the sizes of, what it's of (`of`, e.g. `artist`, and `id`), and its
  `key`, with one of these messages:
  - `Can't make the sizes of a photo or flyer: it can't be read`. It has no sizes until it's replaced, on the admin
    pages, which still have it as it was sent. It's read, and logged, again every time the server starts.
  - `A photo or flyer whose sizes were missing is missing too, e.g. because it was deleted or replaced meanwhile`.
    Unless it was, it's lost from the bucket: the public endpoints, which only ever read sizes, can't tell, so this is
    where it shows.
  - `Failed to make the sizes of a photo or flyer`, for any other reason, e.g. the bucket's. It's tried again the next
    time the server starts.

## Discord

The server reaches Parking Radio's Discord server through a Discord bot of its own (see
[Chat](design/server/chat.md)), whose token and channel are entered on the admin pages (see
[Configuration](design/client/admin/configuration.md#chat)). Each deployment has its own bot, and test deployments
reach a channel of their own, e.g. on a test server, rather than Parking Radio's #chat. To create a bot:

1. On Discord's developer portal (`https://discord.com/developers/applications`), create an application, e.g.
   "parking.chat (test)". Under "Installation", set "Install Link" to "None". Under "Bot", turn off "Public Bot", so
   that only its owner can add it to a server, and turn on the Message Content intent, which lets it read messages'
   text. "Reset Token" shows its token, once.
2. Under "OAuth2", generate a link with the `bot` scope and no permissions, so that the bot only gets permissions on its
   channel (step 3), not on the whole server. Open it, and add the bot to the server.
3. In the channel's permissions, give the bot "View Channel", "Read Message History" and "Manage Webhooks", in that
   channel only.
4. Get the channel's id: with Discord open in a browser, it's the second number in the channel's address,
   `https://discord.com/channels/<server id>/<channel id>`. Enter it with the token on the admin pages.

## Email

The app sends emails as `noreply@<domain>` (e.g. admin invites) through SES. Terraform verifies the domain as an SES
identity, with its DKIM records in Cloudflare, and lets the app's instance send as that one address only. The domain's
MX, SPF and DMARC records, if any, are left to whoever handles its mail, so deploying doesn't conflict with an existing
mail setup.
