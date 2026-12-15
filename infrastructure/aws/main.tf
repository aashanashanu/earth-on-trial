module "storage" {
  source = "./modules/storage"
  name   = var.name
}

module "serverless" {
  source = "./modules/serverless"

  name                      = var.name
  aws_region                = var.aws_region
  aws_partition             = data.aws_partition.current.partition
  aws_account_id            = data.aws_caller_identity.current.account_id
  bedrock_model_id          = var.bedrock_model_id
  max_call_duration_seconds = var.max_call_duration_seconds
  max_concurrent_calls      = var.max_concurrent_calls
  lambda_package_path       = "${path.root}/../../apps/api/dist/lambda.zip"
  table_names               = module.storage.table_names
  table_arns                = module.storage.table_arns
}

module "delivery" {
  source = "./modules/delivery"

  name              = var.name
  api_origin_domain = module.serverless.http_api_domain
}

module "github_deploy" {
  source = "./modules/github-deploy"

  name                     = var.name
  github_oidc_provider_arn = var.github_oidc_provider_arn
  github_oidc_subject      = var.github_oidc_subject
  lambda_function_arns     = module.serverless.lambda_function_arns
  dashboard_bucket_arn     = module.delivery.dashboard_bucket_arn
  distribution_arn         = module.delivery.distribution_arn
}
