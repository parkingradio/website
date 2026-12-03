# This file has the following jobs:
# 1. Generate a private key + CSR locally and get it signed by Cloudflare's Origin CA. The
#    resulting certificate and private key are stored in Secrets Manager (see secrets.tf),
#    for the EC2 instance to read at boot.
# 2. Point the domain at the instance: an A record, proxied through Cloudflare so TLS terminates
#    at their edge.
# 3. When the site is served at the zone apex, manage what's zone-wide: redirect `www.<domain>` to
#    `<domain>`, and have browsers follow the server's Cache-Control.
# 4. Create the Turnstile widget that keeps bots from sending artist applications, and from
#    guessing the team's passwords (its name predates that). Its site key is public, and handed to the
#    client through /api/config. Its secret key goes to the server through Secrets Manager.
data "cloudflare_zone" "this" {
  zone_id = var.cloudflare_zone_id
}

locals {
  # Whether this deployment manages what's zone-wide: the `www` redirect and the zone's settings. Only
  # the deployment at the zone apex does. Others, at a subdomain (e.g. the test deployment), share the
  # zone with it and leave those alone (a `www.` name in front of a subdomain wouldn't work anyway).
  owns_zone = var.domain == data.cloudflare_zone.this.name
}

resource "tls_private_key" "origin" {
  algorithm = "RSA"
  rsa_bits  = 2048
}

resource "tls_cert_request" "origin" {
  private_key_pem = tls_private_key.origin.private_key_pem

  subject {
    common_name = var.domain
  }
}

resource "cloudflare_origin_ca_certificate" "origin" {
  csr                = tls_cert_request.origin.cert_request_pem
  hostnames          = [var.domain]
  request_type       = "origin-rsa"
  requested_validity = 5475
}

resource "cloudflare_dns_record" "app" {
  zone_id = var.cloudflare_zone_id
  name    = var.domain
  type    = "A"
  content = aws_eip.app.public_ip
  proxied = true
  ttl     = 1
}

# Set up the `www` redirect.
resource "cloudflare_dns_record" "www" {
  count = local.owns_zone ? 1 : 0

  zone_id = var.cloudflare_zone_id
  name    = "www.${var.domain}"
  type    = "CNAME"
  content = var.domain
  proxied = true
  ttl     = 1 # must be 1 ("automatic") on a proxied record
}

resource "cloudflare_ruleset" "www_redirect" {
  count = local.owns_zone ? 1 : 0

  zone_id = var.cloudflare_zone_id
  name    = "Redirect www to the apex domain"
  kind    = "zone"
  phase   = "http_request_dynamic_redirect"

  rules = [{
    description = "Redirect www.${var.domain} to ${var.domain}"
    expression  = "http.host eq \"www.${var.domain}\""
    action      = "redirect"
    enabled     = true

    action_parameters = {
      from_value = {
        status_code = 301
        target_url = {
          # Keep the path, so a link to www.<domain>/synth-meetups lands on the right page rather
          # than dumping the visitor on the home page.
          expression = "concat(\"https://${var.domain}\", http.request.uri.path)"
        }
        preserve_query_string = true
      }
    }
  }]
}

# Browser Cache TTL: "Respect existing headers" (0), so that browsers follow the server's Cache-Control
# rather than keeping files Cloudflare caches by default, e.g. /ra-bookmarklet.js, for 4 hours (see
# "Serving the client" in docs/design/server/README.md). Destroying this leaves the setting as it is.
resource "cloudflare_zone_setting" "browser_cache_ttl" {
  count = local.owns_zone ? 1 : 0

  zone_id    = var.cloudflare_zone_id
  setting_id = "browser_cache_ttl"
  value      = 0
}

resource "cloudflare_turnstile_widget" "applications" {
  account_id = data.cloudflare_zone.this.account.id
  name       = "${local.stack_name} applications"
  domains    = [var.domain]
  # Cloudflare decides whether a visitor has to click the checkbox, rather than always asking.
  mode = "managed"
}
