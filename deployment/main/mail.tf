# SES, for the app to send emails as noreply@<domain>. The domain's other mail records are left alone
# (see "Email" in docs/deployment.md).

resource "aws_sesv2_email_identity" "main" {
  email_identity = var.domain
}

# One CNAME per Easy DKIM token, so SES can sign outgoing mail as this domain.
resource "cloudflare_dns_record" "ses_dkim" {
  count = 3

  zone_id = var.cloudflare_zone_id
  name    = "${aws_sesv2_email_identity.main.dkim_signing_attributes[0].tokens[count.index]}._domainkey.${var.domain}"
  type    = "CNAME"
  content = "${aws_sesv2_email_identity.main.dkim_signing_attributes[0].tokens[count.index]}.dkim.amazonses.com"
  proxied = false
  ttl     = 3600
}
