# The server's and nginx's logs, which Docker on the app's instance sends to CloudWatch Logs, so that they're kept
# across deploys, which replace the instance. Each instance writes to a stream named after its ID in each group (see
# templates/docker-compose.prod.yml.tftpl, and "Logs" in docs/deployment.md).
#
# The groups are created here rather than by Docker, so that their retention is set, and so that nothing creates them
# again once the environment is torn down.

resource "aws_cloudwatch_log_group" "server" {
  name              = "${local.stack_name}-server"
  retention_in_days = 90
}

# nginx's log has visitors' addresses (see Logs in docs/design/server/README.md), so it's kept for less time.
resource "aws_cloudwatch_log_group" "nginx" {
  name              = "${local.stack_name}-nginx"
  retention_in_days = 30
}
