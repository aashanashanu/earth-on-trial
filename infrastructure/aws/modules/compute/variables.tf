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

variable "instance_type" {
  type = string
}

variable "private_subnet_id" {
  type = string
}

variable "security_group_id" {
  type = string
}

variable "api_repository_url" {
  type = string
}

variable "api_repository_arn" {
  type = string
}

variable "log_group_name" {
  type = string
}

variable "log_group_arn" {
  type = string
}

variable "table_names" {
  type = map(string)
}

variable "table_arns" {
  type = map(string)
}

variable "bedrock_model_id" {
  type = string
}

variable "max_call_duration" {
  type = number
}

variable "max_concurrent_calls" {
  type = number
}
