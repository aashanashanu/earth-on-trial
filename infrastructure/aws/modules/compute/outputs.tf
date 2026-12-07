output "instance_id" {
  value = aws_instance.api.id
}

output "instance_arn" {
  value = aws_instance.api.arn
}

output "instance_private_dns" {
  value = aws_instance.api.private_dns
}
