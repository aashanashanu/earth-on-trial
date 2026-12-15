moved {
  from = aws_dynamodb_table.report
  to   = module.storage.aws_dynamodb_table.report
}

moved {
  from = aws_s3_bucket.dashboard
  to   = module.delivery.aws_s3_bucket.dashboard
}

moved {
  from = aws_s3_bucket_public_access_block.dashboard
  to   = module.delivery.aws_s3_bucket_public_access_block.dashboard
}

moved {
  from = aws_cloudfront_origin_access_control.dashboard
  to   = module.delivery.aws_cloudfront_origin_access_control.dashboard
}

moved {
  from = aws_cloudfront_distribution.main
  to   = module.delivery.aws_cloudfront_distribution.main
}

moved {
  from = aws_s3_bucket_policy.dashboard
  to   = module.delivery.aws_s3_bucket_policy.dashboard
}

moved {
  from = aws_ssm_parameter.public_url
  to   = module.delivery.aws_ssm_parameter.public_url
}

moved {
  from = aws_iam_role.github_deploy
  to   = module.github_deploy.aws_iam_role.github_deploy
}

moved {
  from = aws_iam_role_policy.github_deploy
  to   = module.github_deploy.aws_iam_role_policy.github_deploy
}
