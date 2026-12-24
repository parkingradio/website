variable "environments" {
  description = "The deployments, by name: that of their GitHub environment and of their workspace in deployment/main. Each one's domain must be its DOMAIN variable in GitHub."
  type        = map(object({ domain = string }))
  default = {
    test       = { domain = "beta.parking.radio" }
    production = { domain = "parking.radio" }
  }
}
