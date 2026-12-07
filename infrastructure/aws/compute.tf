data "aws_ami" "amazon_linux" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-2023*-kernel-6.1-x86_64"]
  }

  filter {
    name   = "state"
    values = ["available"]
  }
}

resource "aws_instance" "api" {
  ami                         = data.aws_ami.amazon_linux.id
  instance_type               = var.instance_type
  subnet_id                   = aws_subnet.private.id
  associate_public_ip_address = false
  vpc_security_group_ids      = [aws_security_group.api.id]
  iam_instance_profile        = aws_iam_instance_profile.api.name
  user_data_replace_on_change = true

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = 20
    encrypted             = true
    delete_on_termination = true
  }

  user_data = templatefile("${path.module}/user-data.sh.tftpl", {
    region          = var.aws_region
    name            = var.name
    image           = "${aws_ecr_repository.api.repository_url}:latest"
    registry        = split("/", aws_ecr_repository.api.repository_url)[0]
    log_group       = aws_cloudwatch_log_group.api.name
    model_id        = var.bedrock_model_id
    state_table     = aws_dynamodb_table.report["state"].name
    calls_table     = aws_dynamodb_table.report["calls"].name
    evidence_table  = aws_dynamodb_table.report["evidence"].name
    max_duration    = var.max_call_duration_seconds
    max_concurrency = var.max_concurrent_calls
  })

  depends_on = [
    aws_route_table_association.private,
    aws_iam_role_policy.api,
  ]

  tags = {
    Name = "${var.name}-api"
  }
}

resource "aws_ssm_parameter" "public_url" {
  name  = "/${var.name}/public-url"
  type  = "String"
  value = "https://${aws_cloudfront_distribution.main.domain_name}"
}
