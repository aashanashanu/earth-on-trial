resource "aws_sqs_queue" "relay_dead_letter" {
  name                        = "${var.name}-relay-dlq.fifo"
  fifo_queue                  = true
  content_based_deduplication = true
  message_retention_seconds   = 300
}

resource "aws_sqs_queue" "relay" {
  name                        = "${var.name}-relay.fifo"
  fifo_queue                  = true
  content_based_deduplication = false
  visibility_timeout_seconds  = 180
  message_retention_seconds   = 300

  redrive_policy = jsonencode({
    deadLetterTargetArn = aws_sqs_queue.relay_dead_letter.arn
    maxReceiveCount     = 3
  })
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "api" {
  name               = "${var.name}-lambda-api"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role" "relay_worker" {
  name               = "${var.name}-lambda-relay"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

resource "aws_iam_role" "end_call" {
  name               = "${var.name}-lambda-end-call"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json
}

data "aws_iam_policy_document" "state_machine_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["states.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "call_deadline" {
  name               = "${var.name}-call-deadline"
  assume_role_policy = data.aws_iam_policy_document.state_machine_assume.json
}

resource "aws_iam_role_policy" "api" {
  name = "${var.name}-lambda-api"
  role = aws_iam_role.api.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Scan",
          "dynamodb:Query",
          "dynamodb:TransactWriteItems",
        ]
        Resource = values(var.table_arns)
      },
      {
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
        ]
        Resource = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "kms:ViaService" = "ssm.${var.aws_region}.amazonaws.com"
          }
          StringLike = {
            "kms:EncryptionContext:PARAMETER_ARN" = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
          }
        }
      },
      {
        Effect   = "Allow"
        Action   = ["sqs:SendMessage"]
        Resource = aws_sqs_queue.relay.arn
      },
      {
        Effect = "Allow"
        Action = [
          "states:StartExecution",
          "states:StopExecution",
        ]
        Resource = [
          aws_sfn_state_machine.call_deadline.arn,
          "arn:${var.aws_partition}:states:${var.aws_region}:${var.aws_account_id}:execution:${var.name}-call-deadline:*",
        ]
      },
    ]
  })
}

resource "aws_iam_role_policy" "relay_worker" {
  name = "${var.name}-lambda-relay"
  role = aws_iam_role.relay_worker.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Scan",
          "dynamodb:Query",
          "dynamodb:TransactWriteItems",
        ]
        Resource = values(var.table_arns)
      },
      {
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
        ]
        Resource = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "kms:ViaService" = "ssm.${var.aws_region}.amazonaws.com"
          }
          StringLike = {
            "kms:EncryptionContext:PARAMETER_ARN" = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
          }
        }
      },
      {
        Effect = "Allow"
        Action = [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
        ]
        Resource = [
          "arn:${var.aws_partition}:bedrock:${var.aws_region}:${var.aws_account_id}:inference-profile/${var.bedrock_model_id}",
          "arn:${var.aws_partition}:bedrock:*::foundation-model/amazon.nova-2-lite-v1:0",
        ]
      },
      {
        Effect   = "Allow"
        Action   = ["bedrock:GetInferenceProfile"]
        Resource = "arn:${var.aws_partition}:bedrock:${var.aws_region}:${var.aws_account_id}:inference-profile/${var.bedrock_model_id}"
      },
      {
        Effect = "Allow"
        Action = [
          "sqs:ReceiveMessage",
          "sqs:DeleteMessage",
          "sqs:GetQueueAttributes",
          "sqs:ChangeMessageVisibility",
        ]
        Resource = aws_sqs_queue.relay.arn
      },
      {
        Effect   = "Allow"
        Action   = ["execute-api:ManageConnections"]
        Resource = "${aws_apigatewayv2_api.websocket.execution_arn}/${aws_apigatewayv2_stage.websocket.name}/POST/@connections/*"
      },
    ]
  })
}

resource "aws_iam_role_policy" "end_call" {
  name = "${var.name}-lambda-end-call"
  role = aws_iam_role.end_call.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "dynamodb:GetItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:TransactWriteItems",
        ]
        Resource = values(var.table_arns)
      },
      {
        Effect = "Allow"
        Action = [
          "ssm:GetParameter",
          "ssm:GetParameters",
          "ssm:GetParametersByPath",
        ]
        Resource = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
      },
      {
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = "*"
        Condition = {
          StringEquals = {
            "kms:ViaService" = "ssm.${var.aws_region}.amazonaws.com"
          }
          StringLike = {
            "kms:EncryptionContext:PARAMETER_ARN" = "arn:${var.aws_partition}:ssm:${var.aws_region}:${var.aws_account_id}:parameter/${var.name}/*"
          }
        }
      },
    ]
  })
}

resource "aws_iam_role_policy" "call_deadline" {
  name = "${var.name}-call-deadline"
  role = aws_iam_role.call_deadline.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["lambda:InvokeFunction"]
        Resource = aws_lambda_function.end_call.arn
      },
    ]
  })
}

resource "aws_cloudwatch_log_group" "http" {
  name              = "/aws/lambda/${var.name}-http"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "websocket" {
  name              = "/aws/lambda/${var.name}-websocket"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "relay_worker" {
  name              = "/aws/lambda/${var.name}-relay"
  retention_in_days = 7
}

resource "aws_cloudwatch_log_group" "end_call" {
  name              = "/aws/lambda/${var.name}-end-call"
  retention_in_days = 7
}

resource "aws_iam_role_policy_attachment" "api_logs" {
  role       = aws_iam_role.api.name
  policy_arn = "arn:${var.aws_partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy_attachment" "relay_logs" {
  role       = aws_iam_role.relay_worker.name
  policy_arn = "arn:${var.aws_partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy_attachment" "end_call_logs" {
  role       = aws_iam_role.end_call.name
  policy_arn = "arn:${var.aws_partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

locals {
  common_environment = {
    NODE_ENV                      = "production"
    BEDROCK_MODEL_ID              = var.bedrock_model_id
    DYNAMODB_HUMANITY_STATE_TABLE = var.table_names["state"]
    DYNAMODB_CALLS_TABLE          = var.table_names["calls"]
    DYNAMODB_EVIDENCE_TABLE       = var.table_names["evidence"]
    MAX_CALL_DURATION_SECONDS     = tostring(var.max_call_duration_seconds)
    MAX_CONCURRENT_CALLS          = tostring(var.max_concurrent_calls)
    SSM_SECRETS_PATH              = "/${var.name}/secrets"
    SSM_PUBLIC_URL_PARAMETER      = "/${var.name}/public-url"
    SSM_WEBSOCKET_URL_PARAMETER   = "/${var.name}/public-websocket-url"
  }
}

resource "aws_lambda_function" "http" {
  function_name    = "${var.name}-http"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  handler          = "lambdaHttp.handler"
  filename         = var.lambda_package_path
  source_code_hash = filebase64sha256(var.lambda_package_path)
  timeout          = 29
  memory_size      = 512
  architectures    = ["arm64"]
  publish          = true

  environment {
    variables = merge(local.common_environment, {
      CALL_END_STATE_MACHINE_ARN = aws_sfn_state_machine.call_deadline.arn
    })
  }

  depends_on = [
    aws_cloudwatch_log_group.http,
    aws_iam_role_policy.api,
    aws_iam_role_policy_attachment.api_logs,
  ]
}

resource "aws_lambda_function" "websocket" {
  function_name    = "${var.name}-websocket"
  role             = aws_iam_role.api.arn
  runtime          = "nodejs22.x"
  handler          = "lambdaWebSocket.handler"
  filename         = var.lambda_package_path
  source_code_hash = filebase64sha256(var.lambda_package_path)
  timeout          = 10
  memory_size      = 256
  architectures    = ["arm64"]
  publish          = true

  environment {
    variables = merge(local.common_environment, {
      RELAY_QUEUE_URL = aws_sqs_queue.relay.url
    })
  }

  depends_on = [
    aws_cloudwatch_log_group.websocket,
    aws_iam_role_policy.api,
    aws_iam_role_policy_attachment.api_logs,
  ]
}

resource "aws_lambda_function" "relay_worker" {
  function_name    = "${var.name}-relay"
  role             = aws_iam_role.relay_worker.arn
  runtime          = "nodejs22.x"
  handler          = "lambdaRelayWorker.handler"
  filename         = var.lambda_package_path
  source_code_hash = filebase64sha256(var.lambda_package_path)
  timeout          = 120
  memory_size      = 512
  architectures    = ["arm64"]
  publish          = true

  environment {
    variables = merge(local.common_environment, {
      WEBSOCKET_MANAGEMENT_ENDPOINT = "https://${aws_apigatewayv2_api.websocket.id}.execute-api.${var.aws_region}.amazonaws.com/${aws_apigatewayv2_stage.websocket.name}"
    })
  }

  depends_on = [
    aws_cloudwatch_log_group.relay_worker,
    aws_iam_role_policy.relay_worker,
    aws_iam_role_policy_attachment.relay_logs,
  ]
}

resource "aws_lambda_function" "end_call" {
  function_name    = "${var.name}-end-call"
  role             = aws_iam_role.end_call.arn
  runtime          = "nodejs22.x"
  handler          = "lambdaEndCall.handler"
  filename         = var.lambda_package_path
  source_code_hash = filebase64sha256(var.lambda_package_path)
  timeout          = 30
  memory_size      = 256
  architectures    = ["arm64"]

  environment {
    variables = local.common_environment
  }

  depends_on = [
    aws_cloudwatch_log_group.end_call,
    aws_iam_role_policy.end_call,
    aws_iam_role_policy_attachment.end_call_logs,
  ]
}

resource "aws_sfn_state_machine" "call_deadline" {
  name     = "${var.name}-call-deadline"
  role_arn = aws_iam_role.call_deadline.arn
  type     = "STANDARD"

  definition = jsonencode({
    StartAt = "WaitForCallDeadline"
    States = {
      WaitForCallDeadline = {
        Type          = "Wait"
        TimestampPath = "$.deadlineAt"
        Next          = "EndCall"
      }
      EndCall = {
        Type     = "Task"
        Resource = "arn:${var.aws_partition}:states:::lambda:invoke"
        Parameters = {
          FunctionName = aws_lambda_function.end_call.arn
          Payload = {
            "callKey.$" = "$.callKey"
          }
        }
        Retry = [{
          ErrorEquals     = ["States.ALL"]
          IntervalSeconds = 5
          MaxAttempts     = 3
          BackoffRate     = 2
        }]
        End = true
      }
    }
  })

  depends_on = [aws_iam_role_policy.call_deadline]
}

resource "aws_lambda_permission" "deadline_end_call" {
  statement_id  = "AllowCallDeadlineStateMachine"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.end_call.function_name
  principal     = "states.amazonaws.com"
  source_arn    = aws_sfn_state_machine.call_deadline.arn
}

resource "aws_lambda_event_source_mapping" "relay" {
  event_source_arn                   = aws_sqs_queue.relay.arn
  function_name                      = aws_lambda_function.relay_worker.arn
  batch_size                         = 1
  maximum_batching_window_in_seconds = 0
  function_response_types            = ["ReportBatchItemFailures"]
}

resource "aws_apigatewayv2_api" "http" {
  name          = "${var.name}-http"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "http" {
  api_id                 = aws_apigatewayv2_api.http.id
  integration_type       = "AWS_PROXY"
  integration_method     = "POST"
  integration_uri        = aws_lambda_function.http.invoke_arn
  payload_format_version = "2.0"
  timeout_milliseconds   = 29000
}

resource "aws_apigatewayv2_route" "http_default" {
  api_id    = aws_apigatewayv2_api.http.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.http.id}"
}

resource "aws_apigatewayv2_stage" "http" {
  api_id      = aws_apigatewayv2_api.http.id
  name        = "$default"
  auto_deploy = true
}

resource "aws_lambda_permission" "http_gateway" {
  statement_id  = "AllowHttpApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.http.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.http.execution_arn}/*/*"
}

resource "aws_apigatewayv2_api" "websocket" {
  name                       = "${var.name}-websocket"
  protocol_type              = "WEBSOCKET"
  route_selection_expression = "$request.body.type"
}

resource "aws_apigatewayv2_integration" "websocket" {
  api_id           = aws_apigatewayv2_api.websocket.id
  integration_type = "AWS_PROXY"
  integration_uri  = aws_lambda_function.websocket.invoke_arn
}

resource "aws_apigatewayv2_route" "websocket_connect" {
  api_id    = aws_apigatewayv2_api.websocket.id
  route_key = "$connect"
  target    = "integrations/${aws_apigatewayv2_integration.websocket.id}"
}

resource "aws_apigatewayv2_route" "websocket_disconnect" {
  api_id    = aws_apigatewayv2_api.websocket.id
  route_key = "$disconnect"
  target    = "integrations/${aws_apigatewayv2_integration.websocket.id}"
}

resource "aws_apigatewayv2_route" "websocket_default" {
  api_id    = aws_apigatewayv2_api.websocket.id
  route_key = "$default"
  target    = "integrations/${aws_apigatewayv2_integration.websocket.id}"
}

resource "aws_apigatewayv2_stage" "websocket" {
  api_id      = aws_apigatewayv2_api.websocket.id
  name        = "live"
  auto_deploy = true
}

resource "aws_lambda_permission" "websocket_gateway" {
  statement_id  = "AllowWebSocketApiGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.websocket.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.websocket.execution_arn}/*/*"
}

resource "aws_ssm_parameter" "websocket_url" {
  name  = "/${var.name}/public-websocket-url"
  type  = "String"
  value = "wss://${aws_apigatewayv2_api.websocket.id}.execute-api.${var.aws_region}.amazonaws.com/${aws_apigatewayv2_stage.websocket.name}"
}
