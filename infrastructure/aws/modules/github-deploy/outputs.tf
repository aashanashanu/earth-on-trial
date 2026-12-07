output "role_arn" {
  value = try(aws_iam_role.github_deploy[0].arn, null)
}

output "role_name" {
  value = try(aws_iam_role.github_deploy[0].name, null)
}

output "policy_name" {
  value = try(aws_iam_role_policy.github_deploy[0].name, null)
}
