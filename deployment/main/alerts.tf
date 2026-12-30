# Alarms for what needs someone's attention (see "Alerts" in docs/deployment.md). They notify the alerts topic, which
# emails var.alert_emails, if any.

resource "aws_sns_topic" "alerts" {
  name = "${local.stack_name}-alerts"
}

locals {
  alert_emails = compact([for email in split(",", var.alert_emails) : trimspace(email)])
}

# Each address gets an email from AWS to confirm that it wants the alerts. By count, since the addresses are
# sensitive: for_each would show them in the plan, and the deploys' logs are public.
resource "aws_sns_topic_subscription" "alert_emails" {
  count = nonsensitive(length(local.alert_emails))

  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = local.alert_emails[count.index]
}

# The site, checked from outside, through Cloudflare. After the instance and the DNS record, so that the check starts
# once the site is up, and a teardown deletes it, and its alarm, before taking the site down.
resource "aws_route53_health_check" "site" {
  type              = "HTTPS"
  fqdn              = var.domain
  port              = 443
  resource_path     = "/healthz"
  enable_sni        = true
  request_interval  = 30
  failure_threshold = 3
  regions           = ["us-east-1", "us-west-2", "eu-west-1"]

  tags = {
    Name = local.stack_name
  }

  depends_on = [aws_eip_association.app, cloudflare_dns_record.app]
}

# A deploy's handover, when the site is down for about 15 seconds, doesn't set it off.
resource "aws_cloudwatch_metric_alarm" "site_down" {
  alarm_name        = "${local.stack_name}-site-down"
  alarm_description = "https://${var.domain}/healthz has failed from outside for 2 minutes: the site, or its database, is down."

  namespace           = "AWS/Route53"
  metric_name         = "HealthCheckStatus"
  dimensions          = { HealthCheckId = aws_route53_health_check.site.id }
  statistic           = "Minimum"
  period              = 60
  evaluation_periods  = 2
  comparison_operator = "LessThanThreshold"
  threshold           = 1

  alarm_actions = [aws_sns_topic.alerts.arn]
  ok_actions    = [aws_sns_topic.alerts.arn]
}

# The alarms on the logs count the server's lines by their level or message, as datapoints of 1 in metrics of the
# environment's namespace, which only have datapoints when lines match. They only notify when they go into alarm, so
# their evaluation periods also say how long they stay in alarm, without notifying again, once the lines stop. The
# messages have no apostrophe: AWS doesn't say how filter patterns take one.
locals {
  soundcloud_message            = "Failed to get the stream of a track from SoundCloud"
  youtube_message               = "Failed to read YouTube"
  youtube_quota_low_message     = "Writing in the YouTube chat is paused, since little is left of the YouTube quota"
  youtube_quota_used_up_message = "The YouTube quota is used up, so the lives cannot be read"
}

# Errors and worse, but the streams' failures, which have an alarm of their own, including lines without a message,
# which `$.msg !=` alone wouldn't match.
resource "aws_cloudwatch_log_metric_filter" "errors" {
  name           = "${local.stack_name}-errors"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ $.level >= 50 && ($.msg NOT EXISTS || $.msg != \"${local.soundcloud_message}\") }"

  metric_transformation {
    namespace = local.stack_name
    name      = "Errors"
    value     = "1"
  }
}

# nginx answers 502 or 504 when it gets no answer from the server, which never answers those itself (see Unavailable in
# docs/design/server/README.md).
resource "aws_cloudwatch_log_metric_filter" "proxy_errors" {
  name           = "${local.stack_name}-proxy-errors"
  log_group_name = aws_cloudwatch_log_group.nginx.name
  pattern        = "[address, time, request, status = 502 || status = 504, size, browser]"

  metric_transformation {
    namespace = local.stack_name
    name      = aws_cloudwatch_log_metric_filter.errors.metric_transformation[0].name
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "errors" {
  alarm_name        = "${local.stack_name}-errors"
  alarm_description = "The server logged an error, or nginx couldn't reach it (502 or 504): see their logs, ${aws_cloudwatch_log_group.server.name} and ${aws_cloudwatch_log_group.nginx.name}."

  namespace           = local.stack_name
  metric_name         = aws_cloudwatch_log_metric_filter.errors.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 6
  datapoints_to_alarm = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "soundcloud" {
  name           = "${local.stack_name}-soundcloud"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ $.msg = \"${local.soundcloud_message}\" }"

  metric_transformation {
    namespace = local.stack_name
    name      = "SoundCloudFailures"
    value     = "1"
  }
}

# Each failure is logged once, and kept for 30 seconds, so while SoundCloud refuses streams, failures come now and then.
resource "aws_cloudwatch_metric_alarm" "soundcloud" {
  alarm_name        = "${local.stack_name}-soundcloud"
  alarm_description = "SoundCloud failed to give the stream of a track, which listeners then can't play, e.g. past its daily limit: see ${aws_cloudwatch_log_group.server.name}."

  namespace           = local.stack_name
  metric_name         = aws_cloudwatch_log_metric_filter.soundcloud.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 12
  datapoints_to_alarm = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "youtube" {
  name           = "${local.stack_name}-youtube"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ $.msg = \"${local.youtube_message}\" }"

  metric_transformation {
    namespace = local.stack_name
    name      = "YouTubeFailures"
    value     = "1"
  }
}

# A read of the lives that fails is tried again 30 seconds later, however often they're read otherwise: mostly failed reads
# for 10 minutes.
resource "aws_cloudwatch_metric_alarm" "youtube" {
  alarm_name        = "${local.stack_name}-youtube"
  alarm_description = "The server has failed to read YouTube for 10 minutes, e.g. because it can't be reached, or because the channel's Google login doesn't work anymore, so lives aren't detected: see ${aws_cloudwatch_log_group.server.name}."

  namespace           = local.stack_name
  metric_name         = aws_cloudwatch_log_metric_filter.youtube.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 2
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 5
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "youtube_quota_low" {
  name           = "${local.stack_name}-youtube-quota-low"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ $.msg = \"${local.youtube_quota_low_message}\" }"

  metric_transformation {
    namespace = local.stack_name
    name      = "YouTubeQuotaLow"
    value     = "1"
  }
}

# The quota's alarms stay in alarm for about 6 hours after the last line, so that they usually notify once a day,
# without one day's keeping the next one's from notifying.
resource "aws_cloudwatch_metric_alarm" "youtube_quota_low" {
  alarm_name        = "${local.stack_name}-youtube-quota-low"
  alarm_description = "Little is left of the day's YouTube quota for copying the chat. What's written in #chat, on Discord, won't be copied to YouTube for the rest of this live, unless it's still on when YouTube renews the quota, usually at 3:00 in Québec. What's written meanwhile never will be. YouTube's messages may still be copied to #chat for a while. Nothing needs doing: lives are still detected. See the server's log, ${aws_cloudwatch_log_group.server.name}."

  namespace           = local.stack_name
  metric_name         = aws_cloudwatch_log_metric_filter.youtube_quota_low.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 72
  datapoints_to_alarm = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_log_metric_filter" "youtube_quota_used_up" {
  name           = "${local.stack_name}-youtube-quota-used-up"
  log_group_name = aws_cloudwatch_log_group.server.name
  pattern        = "{ $.msg = \"${local.youtube_quota_used_up_message}\" }"

  metric_transformation {
    namespace = local.stack_name
    name      = "YouTubeQuotaUsedUp"
    value     = "1"
  }
}

resource "aws_cloudwatch_metric_alarm" "youtube_quota_used_up" {
  alarm_name        = "${local.stack_name}-youtube-quota-used-up"
  alarm_description = "The day's YouTube quota is used up, so the site doesn't detect lives, nor copy messages between YouTube and #chat, on Discord. A live that's already on leaves the site after about 5 minutes. All of it works again on its own when YouTube renews the quota, usually at 3:00 in Québec. To go live before then, start the live if it's already created, or else create it in YouTube Studio or OBS: either way, the site won't show it until the quota is renewed. See the server's log, ${aws_cloudwatch_log_group.server.name}."

  namespace           = local.stack_name
  metric_name         = aws_cloudwatch_log_metric_filter.youtube_quota_used_up.metric_transformation[0].name
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 72
  datapoints_to_alarm = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  threshold           = 1
  treat_missing_data  = "notBreaching"

  alarm_actions = [aws_sns_topic.alerts.arn]
}
