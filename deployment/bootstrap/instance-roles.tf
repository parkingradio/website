# The role of each environment's app instance, with its instance profile, which deployment/main gives to the
# instance by name (see ec2.tf there). They're created here, by hand, so that deploys don't need to write to IAM.
#
# The resources they give access to are created by deployment/main, possibly later, so they're named here rather than
# referred to. Those names must stay the same as in deployment/main (see local.stack_name there). Each environment's
# role must only ever reach its own environment's resources.

resource "aws_iam_role" "instance" {
  for_each = var.environments

  name = "parking-radio-${each.key}-instance"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_instance_profile" "instance" {
  for_each = var.environments

  name = aws_iam_role.instance[each.key].name
  role = aws_iam_role.instance[each.key].name
}

# Shell access through SSM, which the deploy's handover needs too.
resource "aws_iam_role_policy_attachment" "instance_ssm" {
  for_each = var.environments

  role       = aws_iam_role.instance[each.key].name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "instance" {
  for_each = var.environments

  name = "app"
  role = aws_iam_role.instance[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      # Secrets Manager ends the ARN with 6 random characters. A `*` would match other secrets' names too.
      {
        Sid      = "AppSecret"
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = "arn:aws:secretsmanager:us-east-1:${data.aws_caller_identity.current.account_id}:secret:parking-radio-${each.key}-secrets-??????"
      },
      # RDS generates the name of the secret with the database's password, but tags it with the database's ARN. Only AWS
      # can set tags that start with `aws:`. `-restored` is for a database restored from a backup (see "Database
      # migrations" in docs/deployment.md).
      {
        Sid      = "DatabasePassword"
        Effect   = "Allow"
        Action   = "secretsmanager:GetSecretValue"
        Resource = "arn:aws:secretsmanager:us-east-1:${data.aws_caller_identity.current.account_id}:secret:rds!db-*"
        Condition = {
          StringEquals = {
            "aws:ResourceTag/aws:rds:primaryDBInstanceArn" = [
              "arn:aws:rds:us-east-1:${data.aws_caller_identity.current.account_id}:db:parking-radio-${each.key}",
              "arn:aws:rds:us-east-1:${data.aws_caller_identity.current.account_id}:db:parking-radio-${each.key}-restored",
            ]
          }
        }
      },
      {
        Sid      = "PrivateBucketFiles"
        Effect   = "Allow"
        Action   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
        Resource = "arn:aws:s3:::parking-radio-${each.key}-private/*"
      },
      # Without it, S3 says access is denied when asked for a file that doesn't exist, rather than that it doesn't
      # exist.
      {
        Sid      = "PrivateBucketList"
        Effect   = "Allow"
        Action   = "s3:ListBucket"
        Resource = "arn:aws:s3:::parking-radio-${each.key}-private"
      },
      {
        Sid    = "Logs"
        Effect = "Allow"
        Action = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = [
          "arn:aws:logs:us-east-1:${data.aws_caller_identity.current.account_id}:log-group:parking-radio-${each.key}-server:log-stream:*",
          "arn:aws:logs:us-east-1:${data.aws_caller_identity.current.account_id}:log-group:parking-radio-${each.key}-nginx:log-stream:*",
        ]
      },
      # Sending as noreply@<domain>, to anyone.
      {
        Sid       = "Email"
        Effect    = "Allow"
        Action    = ["ses:SendEmail", "ses:SendRawEmail"]
        Resource  = "arn:aws:ses:us-east-1:${data.aws_caller_identity.current.account_id}:identity/*"
        Condition = { StringEquals = { "ses:FromAddress" = "noreply@${each.value.domain}" } }
      },
    ]
  })
}
