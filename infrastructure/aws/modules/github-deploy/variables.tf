variable "name" {
  type = string
}

variable "github_oidc_provider_arn" {
  type     = string
  nullable = true
}

variable "github_oidc_subject" {
  type = string
}

variable "lambda_function_arns" {
  type = list(string)
}

variable "dashboard_bucket_arn" {
  type = string
}

variable "distribution_arn" {
  type = string
}
