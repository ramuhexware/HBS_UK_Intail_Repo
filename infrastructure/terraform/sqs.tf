# =============================================================================
# HBSUK NHS Platform & Model A ADHD Pathway - Terraform AWS SQS Configuration
# =============================================================================

variable "environment" {
  type    = string
  default = "dev"
}

locals {
  standard_queues = toset([
    "hbsuk-referral-ingest-queue",
    "hbsuk-docman-dispatch-queue",
    "hbsuk-notifications-queue",
  ])
}

resource "aws_sqs_queue" "dlq" {
  for_each                  = local.standard_queues
  name                      = "${replace(each.key, "-queue", "-dlq")}-${var.environment}"
  message_retention_seconds = 1209600
  kms_master_key_id         = "alias/aws/sqs"
}

resource "aws_sqs_queue" "standard" {
  for_each                   = local.standard_queues
  name                       = "${each.key}-${var.environment}"
  visibility_timeout_seconds = 60
  kms_master_key_id          = "alias/aws/sqs"

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.dlq[each.key].arn
    maxReceiveCount     = 3
  })
}

resource "aws_sqs_queue" "rio_writeback_dlq" {
  name                        = "hbsuk-rio-writeback-dlq-${var.environment}.fifo"
  fifo_queue                  = true
  content_based_deduplication = true
  message_retention_seconds   = 1209600
  kms_master_key_id           = "alias/aws/sqs"
}

resource "aws_sqs_queue" "rio_writeback" {
  name                        = "hbsuk-rio-writeback-queue-${var.environment}.fifo"
  fifo_queue                  = true
  content_based_deduplication = true
  visibility_timeout_seconds  = 90
  kms_master_key_id           = "alias/aws/sqs"

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.rio_writeback_dlq.arn
    maxReceiveCount     = 5
  })
}
