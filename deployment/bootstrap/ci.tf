# Trust setup for the automated deployment pipeline. This creates an IAM policy with just enough
# permissions to perform what the CI needs to do.

data "aws_caller_identity" "current" {}

data "aws_kms_alias" "rds" {
  name = "alias/aws/rds"
}

data "aws_kms_alias" "secretsmanager" {
  name = "alias/aws/secretsmanager"
}

# The GitHub Actions OIDC provider is account-wide: IAM allows only one per URL per account, and it
# isn't specific to this project. So it's created once per account outside of Terraform (see
# docs/deployment.md) and only looked up here. If this lookup fails, the provider hasn't been created.
#
# Also check that it accepts the audience the trust policy below requires, since a provider set up
# differently may list other audiences than the ones we need.
data "aws_iam_openid_connect_provider" "github_actions" {
  url = "https://token.actions.githubusercontent.com"

  lifecycle {
    postcondition {
      condition     = contains(self.client_id_list, "sts.amazonaws.com")
      error_message = "The existing GitHub Actions OIDC provider does not list sts.amazonaws.com as an audience."
    }
  }
}

# Any job of this repo's workflows that runs in one of the GitHub environments in
# var.environments can assume this role, whatever its workflow. Those environments' settings
# in GitHub restrict them: production runs only from `main`, test from any branch, and both need a
# required reviewer's approval. A `sub` claim listing several values matches if any one of them does.
#
# GitHub gives this repo immutable subjects, which name its owner and itself along with their ids
# (`parkingradio@<owner id>/website@<repo id>`), so that another repo taking its name later can't
# assume the role.
resource "aws_iam_role" "github_actions_deploy" {
  name = "parking-radio-github-actions-deploy"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Federated = data.aws_iam_openid_connect_provider.github_actions.arn }
      Action    = "sts:AssumeRoleWithWebIdentity"
      Condition = {
        StringEquals = {
          "token.actions.githubusercontent.com:aud" = "sts.amazonaws.com"
          "token.actions.githubusercontent.com:sub" = [
            for environment in keys(var.environments) :
            "repo:parkingradio@274848085/website@1451495823:environment:${environment}"
          ]
        }
      }
    }]
  })
}

# IAM Policy allowing the use of roughly the parts of AWS we need.
resource "aws_iam_role_policy" "deploy_scoped" {
  name = "scoped-resources"
  role = aws_iam_role.github_actions_deploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "Secrets"
        Effect = "Allow"
        Action = "secretsmanager:*"
        Resource = [
          "arn:aws:secretsmanager:us-east-1:${data.aws_caller_identity.current.account_id}:secret:parking-radio-*",
          "arn:aws:secretsmanager:us-east-1:${data.aws_caller_identity.current.account_id}:secret:rds!db-*",
        ]
      },
      # Only deployment/main's state: its default workspace and the other workspaces, along with their
      # lock files. The bucket also holds the bootstrap state, which CI has no business touching.
      {
        Sid      = "TerraformStateList"
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = "arn:aws:s3:::${local.state_bucket_name}"
      },
      {
        Sid    = "TerraformState"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
        ]
        Resource = [
          "arn:aws:s3:::${local.state_bucket_name}/main.tfstate*",
          "arn:aws:s3:::${local.state_bucket_name}/env:/*/main.tfstate*",
        ]
      },
      {
        Sid    = "Assets"
        Effect = "Allow"
        Action = "s3:*"
        Resource = [
          "arn:aws:s3:::parking-radio-*-assets",
          "arn:aws:s3:::parking-radio-*-assets/*",
        ]
      },
      # The app's private bucket for any private data (e.g. artist applications).
      {
        Sid    = "PrivateBucket"
        Effect = "Allow"
        Action = "s3:*"
        Resource = [
          "arn:aws:s3:::parking-radio-*-private",
          "arn:aws:s3:::parking-radio-*-private/*",
        ]
      },
      {
        Sid      = "Cloudfront"
        Effect   = "Allow"
        Action   = "cloudfront:*"
        Resource = "*"
      },
      # The certificate for the assets.<domain> alias on the CloudFront distribution. Certificate
      # ARNs contain a generated ID, so there's nothing stable to scope this to.
      {
        Sid      = "Acm"
        Effect   = "Allow"
        Action   = "acm:*"
        Resource = "*"
      },
      # Deploys only give the app's instance its role (see instance-roles.tf). Writing to IAM would let this role give
      # itself any permission.
      {
        Sid      = "PassInstanceRoles"
        Effect   = "Allow"
        Action   = "iam:PassRole"
        Resource = [for role in aws_iam_role.instance : role.arn]
        Condition = {
          StringEquals = {
            "iam:PassedToService" = "ec2.amazonaws.com"
          }
        }
      },
      {
        Sid      = "Ec2"
        Effect   = "Allow"
        Action   = "ec2:*"
        Resource = "*"
      },
      # The deploy's handover runs commands on the app's instances through SSM (see
      # deployment/scripts/handover.sh). The tag doesn't separate test from production, which share this
      # role: the script only ever acts on the instances named exactly after the environment.
      {
        Sid      = "SsmDocument"
        Effect   = "Allow"
        Action   = "ssm:SendCommand"
        Resource = "arn:aws:ssm:us-east-1::document/AWS-RunShellScript"
      },
      {
        Sid      = "SsmInstances"
        Effect   = "Allow"
        Action   = "ssm:SendCommand"
        Resource = "arn:aws:ec2:us-east-1:${data.aws_caller_identity.current.account_id}:instance/*"
        Condition = {
          StringLike = {
            "ssm:resourceTag/Name" = "parking-radio-*"
          }
        }
      },
      {
        Sid    = "SsmCommands"
        Effect = "Allow"
        Action = [
          "ssm:GetCommandInvocation",
          "ssm:DescribeInstanceInformation",
        ]
        Resource = "*"
      },
      # The log groups of the server's and nginx's logs (see deployment/main/logs.tf).
      {
        Sid      = "LogGroups"
        Effect   = "Allow"
        Action   = "logs:*"
        Resource = "arn:aws:logs:us-east-1:${data.aws_caller_identity.current.account_id}:log-group:parking-radio-*"
      },
      # Listing log groups can't be scoped to some of them. It only gives their names and settings.
      {
        Sid      = "LogGroupsDescribe"
        Effect   = "Allow"
        Action   = "logs:DescribeLogGroups"
        Resource = "*"
      },
      # The alerts (see deployment/main/alerts.tf). Their metric filters are on the log groups, above.
      {
        Sid      = "AlertsTopic"
        Effect   = "Allow"
        Action   = "sns:*"
        Resource = "arn:aws:sns:us-east-1:${data.aws_caller_identity.current.account_id}:parking-radio-*"
      },
      {
        Sid      = "Alarms"
        Effect   = "Allow"
        Action   = "cloudwatch:*"
        Resource = "arn:aws:cloudwatch:us-east-1:${data.aws_caller_identity.current.account_id}:alarm:parking-radio-*"
      },
      # Health checks have generated IDs, and creating one can't be scoped. Only their actions: not the hosted zones'.
      {
        Sid      = "HealthCheckCreate"
        Effect   = "Allow"
        Action   = "route53:CreateHealthCheck"
        Resource = "*"
      },
      {
        Sid    = "HealthChecks"
        Effect = "Allow"
        Action = [
          "route53:GetHealthCheck",
          "route53:UpdateHealthCheck",
          "route53:DeleteHealthCheck",
          "route53:ChangeTagsForResource",
          "route53:ListTagsForResource",
        ]
        Resource = "arn:aws:route53:::healthcheck/*"
      },
      {
        Sid      = "RDS"
        Effect   = "Allow"
        Action   = "rds:*"
        Resource = "*"
      },
      # RDS needs its service-linked role, which it creates on behalf of the caller the first time an
      # RDS resource is created in the account.
      {
        Sid      = "RdsServiceLinkedRole"
        Effect   = "Allow"
        Action   = "iam:CreateServiceLinkedRole"
        Resource = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:role/aws-service-role/rds.amazonaws.com/AWSServiceRoleForRDS"
        Condition = {
          StringEquals = {
            "iam:AWSServiceName" = "rds.amazonaws.com"
          }
        }
      },
      {
        Sid      = "Ses"
        Effect   = "Allow"
        Action   = "ses:*"
        Resource = "*"
      },
      # Needed for RDS storage encryption (aws/rds) and the auto-generated master
      # password secret (aws/secretsmanager).
      {
        Sid    = "Kms"
        Effect = "Allow"
        Action = [
          "kms:CreateGrant",
          "kms:DescribeKey",
          "kms:Decrypt",
          "kms:Encrypt",
          "kms:GenerateDataKey*",
        ]
        Resource = [
          data.aws_kms_alias.rds.target_key_arn,
          data.aws_kms_alias.secretsmanager.target_key_arn,
        ]
      },
    ]
  })
}
