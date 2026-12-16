mock_provider "aws" {
  mock_data "aws_availability_zones" {
    defaults = {
      names    = ["us-east-2a"]
      zone_ids = ["use2-az1"]
    }
  }

  mock_data "aws_iam_policy_document" {
    defaults = {
      json = "{\"Version\":\"2012-10-17\",\"Statement\":[]}"
    }
  }

  mock_data "aws_partition" {
    defaults = {
      partition = "aws"
    }
  }

  mock_data "aws_caller_identity" {
    defaults = {
      account_id = "123456789012"
    }
  }
}

run "role_disabled_without_provider" {
  command = plan

  variables {
    github_oidc_provider_arn = null
  }

  assert {
    condition     = module.github_deploy.role_name == null && module.github_deploy.policy_name == null
    error_message = "The deployment role must be optional."
  }
}

run "role_enabled_for_existing_provider" {
  command = plan

  variables {
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
  }

  assert {
    condition     = module.github_deploy.role_name == "earth-on-trial-github-deploy" && module.github_deploy.policy_name == "earth-on-trial-github-deploy"
    error_message = "Enabling the existing OIDC provider must create the role and policy."
  }

  assert {
    condition     = var.github_oidc_subject == "repo:aashanashanu@40718923/earth-on-trial@1484006356:environment:main"
    error_message = "The deployment role must use the main environment subject."
  }
}

run "lambda_waiter_permission_is_scoped" {
  command = plan

  module {
    source = "./modules/github-deploy"
  }

  variables {
    name                     = "earth-on-trial"
    github_oidc_provider_arn = "arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com"
    github_oidc_subject      = "repo:aashanashanu/earth-on-trial:environment:main"
    lambda_function_arns     = ["arn:aws:lambda:us-east-2:123456789012:function:earth-on-trial-http"]
    dashboard_bucket_arn     = "arn:aws:s3:::example-dashboard"
    distribution_arn         = "arn:aws:cloudfront::123456789012:distribution/example"
  }

  assert {
    condition = anytrue([
      for statement in data.aws_iam_policy_document.github_deploy[0].statement :
      contains(statement.actions, "lambda:GetFunction") &&
      toset(statement.resources) == toset(var.lambda_function_arns)
    ])
    error_message = "The Lambda waiter must be allowed to read only the configured functions."
  }
}

run "legacy_environment_subject_accepted" {
  command = plan

  variables {
    github_oidc_subject = "repo:aashanashanu/earth-on-trial:environment:main"
  }
}

run "branch_subject_rejected" {
  command = plan

  variables {
    github_oidc_subject = "repo:aashanashanu/earth-on-trial:ref:refs/heads/main"
  }

  expect_failures = [var.github_oidc_subject]
}

run "wildcard_subject_rejected" {
  command = plan

  variables {
    github_oidc_subject = "repo:aashanashanu/earth-on-trial:*"
  }

  expect_failures = [var.github_oidc_subject]
}
