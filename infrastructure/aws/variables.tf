variable "aws_region" {
  description = "AWS region supporting CloudFront VPC origins and the chosen Bedrock profile."
  type        = string
  default     = "us-east-2"
}

variable "name" {
  description = "Unique deployment name within the account and region."
  type        = string
  default     = "earth-on-trial"

  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{0,30}$", var.name))
    error_message = "Use 1-31 lowercase letters, digits, or hyphens, beginning with a letter."
  }
}

variable "instance_type" {
  description = "Single x86_64 EC2 instance for the API."
  type        = string
  default     = "t3.small"
}

variable "bedrock_model_id" {
  description = "Nova 2 Lite inference profile ID available in the selected region."
  type        = string
  default     = "us.amazon.nova-2-lite-v1:0"

  validation {
    condition     = can(regex("^(us|eu|jp|global)\\.amazon\\.nova-2-lite-v1:0$", var.bedrock_model_id))
    error_message = "Use a Nova 2 Lite geographic or global inference profile ID."
  }
}

variable "max_call_duration_seconds" {
  description = "Best-effort per-call duration limit."
  type        = number
  default     = 240

  validation {
    condition     = var.max_call_duration_seconds >= 1 && var.max_call_duration_seconds <= 86400 && floor(var.max_call_duration_seconds) == var.max_call_duration_seconds
    error_message = "The duration must be an integer between 1 and 86400."
  }
}

variable "max_concurrent_calls" {
  description = "Best-effort call concurrency limit for the single API process."
  type        = number
  default     = 3

  validation {
    condition     = var.max_concurrent_calls >= 1 && floor(var.max_concurrent_calls) == var.max_concurrent_calls
    error_message = "The concurrency must be a positive integer."
  }
}
