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
}

run "wildcard_subject_rejected" {
  command = plan

  variables {
    github_oidc_subject = "repo:aashanashanu/earth-on-trial:*"
  }

  expect_failures = [var.github_oidc_subject]
}
