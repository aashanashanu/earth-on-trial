module "network" {
  source = "./modules/network"
  name   = var.name
}

module "storage" {
  source = "./modules/storage"
  name   = var.name
}

module "compute" {
  source = "./modules/compute"

  name                 = var.name
  aws_region           = var.aws_region
  aws_partition        = data.aws_partition.current.partition
  aws_account_id       = data.aws_caller_identity.current.account_id
  instance_type        = var.instance_type
  private_subnet_id    = module.network.private_subnet_id
  security_group_id    = module.network.security_group_id
  api_repository_url   = module.storage.api_repository_url
  api_repository_arn   = module.storage.api_repository_arn
  log_group_name       = module.storage.log_group_name
  log_group_arn        = module.storage.log_group_arn
  table_names          = module.storage.table_names
  table_arns           = module.storage.table_arns
  bedrock_model_id     = var.bedrock_model_id
  max_call_duration    = var.max_call_duration_seconds
  max_concurrent_calls = var.max_concurrent_calls
}

module "delivery" {
  source = "./modules/delivery"

  name                     = var.name
  api_instance_arn         = module.compute.instance_arn
  api_instance_private_dns = module.compute.instance_private_dns
}

module "github_deploy" {
  source = "./modules/github-deploy"

  name                     = var.name
  aws_region               = var.aws_region
  aws_partition            = data.aws_partition.current.partition
  github_oidc_provider_arn = var.github_oidc_provider_arn
  github_oidc_subject      = var.github_oidc_subject
  api_repository_arn       = module.storage.api_repository_arn
  api_instance_arn         = module.compute.instance_arn
  dashboard_bucket_arn     = module.delivery.dashboard_bucket_arn
  distribution_arn         = module.delivery.distribution_arn
}
