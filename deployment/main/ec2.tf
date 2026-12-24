# This file provisions the app server: a single EC2 instance running the Docker Compose stack,
# reached only through Cloudflare and given a stable public Elastic IP.
#
# A deploy that replaces the instance creates the new one first, hands over from the old one's app
# to the new one's (terraform_data.handover), then moves the Elastic IP and destroys the old one
# (see "How a deploy hands over" in docs/deployment.md).
#
# Its IAM role, which grants just what the app needs along with shell access via SSM, comes from
# deployment/bootstrap (see instance-roles.tf there), so that deploys don't need to write to IAM.
data "aws_region" "current" {}

data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-2023*-arm64"]
  }

  filter {
    name   = "architecture"
    values = ["arm64"]
  }
}

resource "aws_eip" "app" {
  domain = "vpc"

  # So that the workflows can find the address by name, to mask it in their public logs, and so that the
  # instance holding it can be found.
  tags = {
    Name = local.stack_name
  }
}

# The new association moves the address from the old instance to the new one, once the handover is
# done. Deleting the old association afterwards then finds nothing to do.
resource "aws_eip_association" "app" {
  instance_id         = aws_instance.app.id
  allocation_id       = aws_eip.app.id
  allow_reassociation = true

  depends_on = [terraform_data.handover]

  lifecycle {
    create_before_destroy = true
  }
}

# The role that the instance had before deployment/bootstrap created it, with its policies here and in other files.
# It's only kept until every environment has been deployed without it: deleting it in the same deploy would take
# the old instance's permissions away before the handover.
resource "aws_iam_role" "app" {
  name = "${local.stack_name}-app"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "ec2.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "ssm" {
  role       = aws_iam_role.app.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_role_policy" "secrets" {
  name = "read-secrets"
  role = aws_iam_role.app.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect = "Allow"
      Action = "secretsmanager:GetSecretValue"
      Resource = [
        aws_db_instance.main.master_user_secret[0].secret_arn,
        aws_secretsmanager_secret.app.arn,
      ]
    }]
  })
}

resource "aws_iam_instance_profile" "app" {
  name = "${local.stack_name}-app"
  role = aws_iam_role.app.name
}

# With no subnet, AWS puts the instance in the default VPC's default subnet of a zone it chooses, so
# that a shortage of the instance type in one zone doesn't block deploys. Each default subnet gives
# the instance a public IPv4 of its own, which it pulls the images through before the Elastic IP
# moves to it (see #81). Without one, it fails to prepare and is terminated, leaving the site up.
resource "aws_instance" "app" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = "t4g.micro"
  vpc_security_group_ids = [aws_security_group.ec2.id]

  # By name, so that deploys don't need to read IAM either. If it doesn't exist, e.g. because bootstrap wasn't
  # applied, AWS refuses to create the instance, and the old one keeps serving.
  iam_instance_profile = "${local.stack_name}-instance"

  # The app runs in a container on Docker's default bridge network, which adds a hop between the
  # container and the host's NIC. The default hop limit of 1 isn't enough for the AWS SDK running
  # inside the container to complete the IMDSv2 token exchange, so credentials silently fail to
  # load unless we raise it.
  metadata_options {
    http_tokens                 = "required"
    http_put_response_hop_limit = 2
  }

  user_data = templatefile("${path.module}/../templates/user_data.sh.tftpl", {
    aws_region         = data.aws_region.current.region
    environment        = terraform.workspace
    domain             = var.domain
    assets_domain      = local.assets_domain
    private_bucket     = aws_s3_bucket.private.id
    turnstile_site_key = cloudflare_turnstile_widget.applications.sitekey
    db_secret_arn      = aws_db_instance.main.master_user_secret[0].secret_arn
    db_username        = aws_db_instance.main.username
    db_endpoint        = aws_db_instance.main.endpoint
    db_name            = aws_db_instance.main.db_name
    secret_arn         = aws_secretsmanager_secret.app.arn
    compose_file = templatefile("${path.module}/../templates/docker-compose.prod.yml.tftpl", {
      image            = "${var.ghcr_image}:${var.app_image_tag}"
      aws_region       = data.aws_region.current.region
      server_log_group = aws_cloudwatch_log_group.server.name
      nginx_log_group  = aws_cloudwatch_log_group.nginx.name
    })
    nginx_conf = templatefile("${path.module}/../templates/nginx.conf.tftpl", {
      domain = var.domain
    })
  })
  user_data_replace_on_change = true

  lifecycle {
    # Replace the instance whenever secrets change, since secrets are read when the instance boots.
    replace_triggered_by = [aws_secretsmanager_secret_version.app]

    # The new instance is prepared while the old one serves. This also applies to everything the
    # instance depends on (e.g. the database, the security group, the secret):
    # a change that replaces one of them would create its replacement first, and collide on its name.
    create_before_destroy = true
  }

  # Make sure the secret has been created before proceeding with the EC2 instance. Otherwise, on
  # failure to obtain it, the EC2 instance would be brought up and it would fail at boot time when
  # failing to retrieve it from Secrets Manager.
  depends_on = [aws_secretsmanager_secret_version.app]

  tags = {
    Name = local.stack_name
  }
}

# Hands over from the environment's old instance to the new one whenever the instance is replaced:
# it stops the old app and starts the new one, which the Elastic IP then moves to, or rolls back and
# fails the apply. See deployment/scripts/handover.sh.
resource "terraform_data" "handover" {
  triggers_replace = aws_instance.app.id

  provisioner "local-exec" {
    interpreter = ["bash"]
    command     = "${path.module}/../scripts/handover.sh"

    # None of these may be sensitive, or Terraform hides the script's output.
    environment = {
      INSTANCE_ID = aws_instance.app.id
      STACK_NAME  = local.stack_name
      DOMAIN      = var.domain
      REGION      = data.aws_region.current.region
      ADDRESS_ID  = aws_eip.app.id
    }
  }
}
