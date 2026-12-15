variable "name" {
  type = string
}

variable "aws_region" {
  type = string
}

variable "aws_partition" {
  type = string
}

variable "aws_account_id" {
  type = string
}

variable "bedrock_model_id" {
  type = string
}

variable "max_call_duration_seconds" {
  type = number
}

variable "max_concurrent_calls" {
  type = number
}

variable "lambda_package_path" {
  type = string
}

variable "table_names" {
  type = map(string)
}

variable "table_arns" {
  type = map(string)
}
