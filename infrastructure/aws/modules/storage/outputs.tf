output "table_names" {
  value = { for key, table in aws_dynamodb_table.report : key => table.name }
}

output "table_arns" {
  value = { for key, table in aws_dynamodb_table.report : key => table.arn }
}

output "api_repository_url" {
  value = aws_ecr_repository.api.repository_url
}

output "api_repository_arn" {
  value = aws_ecr_repository.api.arn
}

output "log_group_name" {
  value = aws_cloudwatch_log_group.api.name
}

output "log_group_arn" {
  value = aws_cloudwatch_log_group.api.arn
}
