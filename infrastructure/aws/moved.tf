moved {
  from = aws_vpc.main
  to   = module.network.aws_vpc.main
}

moved {
  from = aws_internet_gateway.main
  to   = module.network.aws_internet_gateway.main
}

moved {
  from = aws_subnet.public
  to   = module.network.aws_subnet.public
}

moved {
  from = aws_subnet.private
  to   = module.network.aws_subnet.private
}

moved {
  from = aws_route_table.public
  to   = module.network.aws_route_table.public
}

moved {
  from = aws_route_table.private
  to   = module.network.aws_route_table.private
}

moved {
  from = aws_route_table_association.public
  to   = module.network.aws_route_table_association.public
}

moved {
  from = aws_route_table_association.private
  to   = module.network.aws_route_table_association.private
}

moved {
  from = aws_eip.nat
  to   = module.network.aws_eip.nat
}

moved {
  from = aws_nat_gateway.main
  to   = module.network.aws_nat_gateway.main
}

moved {
  from = aws_security_group.api
  to   = module.network.aws_security_group.api
}

moved {
  from = aws_dynamodb_table.report
  to   = module.storage.aws_dynamodb_table.report
}

moved {
  from = aws_ecr_repository.api
  to   = module.storage.aws_ecr_repository.api
}

moved {
  from = aws_cloudwatch_log_group.api
  to   = module.storage.aws_cloudwatch_log_group.api
}

moved {
  from = aws_iam_role.api
  to   = module.compute.aws_iam_role.api
}

moved {
  from = aws_iam_instance_profile.api
  to   = module.compute.aws_iam_instance_profile.api
}

moved {
  from = aws_iam_role_policy_attachment.ssm
  to   = module.compute.aws_iam_role_policy_attachment.ssm
}

moved {
  from = aws_iam_role_policy.api
  to   = module.compute.aws_iam_role_policy.api
}

moved {
  from = aws_instance.api
  to   = module.compute.aws_instance.api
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
  from = aws_cloudfront_vpc_origin.api
  to   = module.delivery.aws_cloudfront_vpc_origin.api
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
