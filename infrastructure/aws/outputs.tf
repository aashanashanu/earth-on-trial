output "public_url" {
  value = module.delivery.public_url
}

output "dashboard_bucket" {
  value = module.delivery.dashboard_bucket
}

output "distribution_id" {
  value = module.delivery.distribution_id
}

output "api_repository_url" {
  value = module.storage.api_repository_url
}

output "api_instance_id" {
  value = module.compute.instance_id
}

output "secret_parameter_prefix" {
  value = "/${var.name}/secrets/"
}

output "github_deployment_role_arn" {
  value = module.github_deploy.role_arn
}
