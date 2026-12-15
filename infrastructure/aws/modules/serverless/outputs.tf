output "http_api_endpoint" {
  value = aws_apigatewayv2_api.http.api_endpoint
}

output "http_api_domain" {
  value = trimprefix(aws_apigatewayv2_api.http.api_endpoint, "https://")
}

output "websocket_url" {
  value = "wss://${aws_apigatewayv2_api.websocket.id}.execute-api.${var.aws_region}.amazonaws.com/${aws_apigatewayv2_stage.websocket.name}"
}

output "http_lambda_name" {
  value = aws_lambda_function.http.function_name
}

output "websocket_lambda_name" {
  value = aws_lambda_function.websocket.function_name
}

output "relay_worker_lambda_name" {
  value = aws_lambda_function.relay_worker.function_name
}

output "end_call_lambda_name" {
  value = aws_lambda_function.end_call.function_name
}

output "lambda_function_names" {
  value = [
    aws_lambda_function.http.function_name,
    aws_lambda_function.websocket.function_name,
    aws_lambda_function.relay_worker.function_name,
    aws_lambda_function.end_call.function_name,
  ]
}

output "lambda_function_arns" {
  value = [
    aws_lambda_function.http.arn,
    aws_lambda_function.websocket.arn,
    aws_lambda_function.relay_worker.arn,
    aws_lambda_function.end_call.arn,
  ]
}
