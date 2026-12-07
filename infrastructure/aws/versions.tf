terraform {
  required_version = ">= 1.5.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.0"
    }
  }
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = {
      Project = var.name
    }
  }
}

data "aws_caller_identity" "current" {}
data "aws_partition" "current" {}

data "aws_availability_zones" "available" {
  state = "available"

  filter {
    name   = "zone-type"
    values = ["availability-zone"]
  }
}

locals {
  supported_availability_zones = [
    for index, zone_id in data.aws_availability_zones.available.zone_ids :
    data.aws_availability_zones.available.names[index]
    if !contains(["use1-az3", "usw1-az2", "apne1-az3", "cac1-az3"], zone_id)
  ]
}
