output "public_url" {
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "dashboard_bucket" {
  value = aws_s3_bucket.dashboard.bucket
}

output "distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "api_repository_url" {
  value = aws_ecr_repository.api.repository_url
}

output "api_instance_id" {
  value = aws_instance.api.id
}

output "secret_parameter_prefix" {
  value = "/${var.name}/secrets/"
}

output "github_deployment_role_arn" {
  value = try(aws_iam_role.github_deploy[0].arn, null)
}
