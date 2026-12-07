output "private_subnet_id" {
  value      = aws_subnet.private.id
  depends_on = [aws_route_table_association.private]
}

output "security_group_id" {
  value = aws_security_group.api.id
}
