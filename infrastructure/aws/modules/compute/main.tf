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
  subnet_id                   = var.private_subnet_id
  associate_public_ip_address = false
  vpc_security_group_ids      = [var.security_group_id]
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
    image           = "${var.api_repository_url}:latest"
    registry        = split("/", var.api_repository_url)[0]
    log_group       = var.log_group_name
    model_id        = var.bedrock_model_id
    state_table     = var.table_names["state"]
    calls_table     = var.table_names["calls"]
    evidence_table  = var.table_names["evidence"]
    max_duration    = var.max_call_duration
    max_concurrency = var.max_concurrent_calls
  })

  depends_on = [
    aws_iam_role_policy.api,
  ]

  tags = {
    Name = "${var.name}-api"
  }
}
