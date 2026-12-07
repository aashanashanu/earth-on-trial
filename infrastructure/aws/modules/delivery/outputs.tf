output "public_url" {
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}

output "dashboard_bucket" {
  value = aws_s3_bucket.dashboard.bucket
}

output "dashboard_bucket_arn" {
  value = aws_s3_bucket.dashboard.arn
}

output "distribution_id" {
  value = aws_cloudfront_distribution.main.id
}

output "distribution_arn" {
  value = aws_cloudfront_distribution.main.arn
}
