variable "name" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "aws_partition" {
  type = string
}

variable "github_oidc_provider_arn" {
  type     = string
  nullable = true
}

variable "github_oidc_subject" {
  type = string
}

variable "api_repository_arn" {
  type = string
}

variable "api_instance_arn" {
  type = string
}

variable "dashboard_bucket_arn" {
  type = string
}

variable "distribution_arn" {
  type = string
}
