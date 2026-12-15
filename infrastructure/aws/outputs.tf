output "public_url" {
  value = module.delivery.public_url
}

output "dashboard_bucket" {
  value = module.delivery.dashboard_bucket
}

output "distribution_id" {
  value = module.delivery.distribution_id
}

output "http_api_endpoint" {
  value = module.serverless.http_api_endpoint
}

output "websocket_url" {
  value = module.serverless.websocket_url
}

output "lambda_function_names" {
  value = module.serverless.lambda_function_names
}

output "http_lambda_name" {
  value = module.serverless.http_lambda_name
}

output "websocket_lambda_name" {
  value = module.serverless.websocket_lambda_name
}

output "relay_worker_lambda_name" {
  value = module.serverless.relay_worker_lambda_name
}

output "end_call_lambda_name" {
  value = module.serverless.end_call_lambda_name
}

output "secret_parameter_prefix" {
  value = "/${var.name}/secrets/"
}

output "github_deployment_role_arn" {
  value = module.github_deploy.role_arn
}
