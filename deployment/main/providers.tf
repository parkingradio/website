terraform {
  required_version = ">= 1.10"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
    tls = {
      source  = "hashicorp/tls"
      version = "~> 4.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.0"
    }
  }
}

# Only the region: the credentials come from the environment, which the deploy's handover script also
# uses for the AWS CLI (see terraform_data.handover in ec2.tf). Credentials set here wouldn't reach it.
provider "aws" {
  region = "us-east-1"

  # Attempts per AWS call, 25 by default. A launch AWS has no capacity for (InsufficientInstanceCapacity)
  # is retried this many times, so the deploy fails within a few minutes rather than about 50. A
  # `timeouts { create }` on the instance wouldn't bound those retries, only the wait for it to run.
  max_retries = 12
}

provider "cloudflare" {
  api_token = var.cloudflare_api_token
}
