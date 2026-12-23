variable "cloudflare_api_token" {
  description = "Cloudflare API token (see docs/deployment.md for the permissions it needs)"
  type        = string
  sensitive   = true
}

variable "cloudflare_zone_id" {
  description = "Zone ID in Cloudflare for the zone containing var.domain"
  type        = string
}

variable "domain" {
  description = "Full domain name the site is served at"
  type        = string
}

variable "ghcr_image" {
  description = "GHCR image reference (without tag) for the app"
  type        = string
  default     = "ghcr.io/parkingradio/website"
}

variable "app_image_tag" {
  description = "Tag of the app image (in the ghcr_image repository) to deploy."
  type        = string
}

variable "alert_emails" {
  description = "Comma-separated email addresses that the alarms notify, if any (see Alerts in docs/deployment.md)"
  type        = string
  default     = ""
  sensitive   = true
}
