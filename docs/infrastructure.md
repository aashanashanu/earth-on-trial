# AWS infrastructure

The Terraform configuration in [infrastructure/aws](../infrastructure/aws) describes a serverless deployment. It does not imply that resources have been provisioned or that the deployed voice path has been validated. Do not apply it until you have backed up Terraform state, reviewed the plan, and approved the resulting AWS and Twilio costs.

## Architecture

```mermaid
flowchart TB
    browser[Browser dashboard] --> cf[CloudFront]
    cf -->|static files| s3[Private S3 bucket]
    cf -->|HTTP API and Twilio webhooks| http[API Gateway HTTP API]
    http --> api[HTTP Lambda]
    twilio[Twilio Conversation Relay] -->|WSS| ws[API Gateway WebSocket API]
    ws --> router[WebSocket Lambda]
    router --> queue[SQS FIFO queue]
    queue --> worker[Relay worker Lambda]
    worker -->|responses via @connections| ws
    api --> db[(DynamoDB)]
    worker --> db
    worker --> bedrock[Amazon Bedrock]
    api --> ssm[Parameter Store]
    worker --> ssm
```

The dashboard and HTTP API use the CloudFront URL. The Twilio Conversation Relay connection uses the separate `websocket_url` output directly. API Gateway routes WebSocket messages to a Lambda that queues them; an SQS FIFO worker processes them in order and sends generated text back over the API Gateway connection. The worker and HTTP handlers run outside the customer VPC, so this deployment does not require a NAT Gateway.

The Lambda and API Gateway design is a substantial change from the original EC2 WebSocket server. Conversation/call state must be stored outside Lambda memory. Transient active-call state contains the raw Twilio CallSid only until terminal confirmation; the Step Functions execution receives only the hashed call key. The implementation and local tests do not by themselves prove that Twilio, API Gateway, SQS ordering, Bedrock streaming, and call-limit behavior work together in a live deployment.

## Resources

| Resource | Purpose |
| --- | --- |
| Lambda and Step Functions | HTTP handler, WebSocket event handler, relay worker, and call-ending handler. A Standard workflow waits to the configured call deadline and invokes the end-call handler; terminal callbacks stop the workflow. |
| API Gateway | HTTP API for REST and Twilio webhooks; WebSocket API for Conversation Relay. |
| SQS FIFO | Buffers relay messages for ordered, asynchronous processing; main and dead-letter queues retain messages for at most five minutes each. |
| DynamoDB | On-demand `state`, `calls`, and `evidence` tables with TTL. The `state` table also holds transient serverless call and relay state. |
| S3 and CloudFront | Private dashboard bucket served through CloudFront origin access control. HTTP API and webhook paths are proxied through CloudFront; the WebSocket URL is a separate API Gateway endpoint. |
| Bedrock | Nova 2 Lite dialogue and evidence evaluation. Token usage is billed separately from Lambda and API Gateway. |
| Systems Manager Parameter Store | Public URLs and operator-created `SecureString` parameters. Standard parameters have no additional Parameter Store charge; use the AWS-managed SSM key. |
| CloudWatch Logs | Lambda logs, configured for seven-day retention. |
| IAM | Lambda execution roles, API Gateway invoke permissions, and optional GitHub OIDC deployment role. |

This configuration does not create EC2, a VPC, NAT Gateway, EIP, ECR repository, or managed-instance Systems Manager access. It preserves the DynamoDB report tables, S3 dashboard bucket, CloudFront distribution, public URL parameter, and optional GitHub OIDC role where Terraform state permits in-place updates.

## Cost and limits

Lambda, API Gateway, SQS, DynamoDB on-demand, S3 requests, CloudFront requests/data transfer, and Bedrock model usage are primarily usage-based. There can still be charges for stored objects, retained logs, data transfer, and queue/API requests; this is not a guarantee of a zero bill when idle. See current [AWS Lambda pricing](https://aws.amazon.com/lambda/pricing/), [API Gateway pricing](https://aws.amazon.com/api-gateway/pricing/), and [Systems Manager Parameter Store pricing](https://aws.amazon.com/systems-manager/pricing/).

Call duration, concurrency, and model-output limits are important spend safeguards, not a hard AWS spending cap. Set billing alerts and test Twilio and Bedrock costs with explicit approval. The relay worker uses the account's shared Lambda concurrency pool rather than reserved concurrency, which may be unavailable on low-quota accounts. Service-level limits do not prevent all third-party charges.

## Secrets and configuration

Create Twilio and browser-access parameters separately under the prefix shown by `terraform output -raw secret_parameter_prefix`, as single-line `SecureString` values. Keep the existing SSM Parameter Store approach; do not put secrets in Git, Terraform variables/state, GitHub variables, or committed files. The Lambda roles can read parameters under this application's prefix. Limit operator access to those parameters and avoid logging their values.

Terraform manages the public URL and WebSocket URL parameters. The HTTP base URL is the CloudFront output; the WebSocket URL is the API Gateway `websocket_url` output.

## Deployment and migration

Build the Lambda artifact before planning or applying:

```sh
npm ci
npm run package:lambda --workspace=@earth-on-trial/api
```

Terraform reads `apps/api/dist/lambda.zip` to create the functions. The GitHub Actions workflow can update function code and upload the dashboard after the initial infrastructure deployment; it does not apply Terraform.

The first plan against an existing EC2 deployment is expected to remove the EC2 instance, VPC, NAT Gateway, EIP, security group, instance IAM resources, ECR repository, and EC2 log group. The S3 bucket, CloudFront distribution, and DynamoDB tables are intended to remain, but review every proposed replacement or deletion. If the old ECR repository contains images, empty it before applying its removal. Back up state and report data; do not apply until you have verified the plan and accepted downtime and resource deletion.

If CloudFront rejects VPC origin deletion because the distribution is still using it, first apply a targeted plan for `module.delivery.aws_cloudfront_distribution.main` to switch the distribution to the HTTP API origin. After that update finishes, generate and review a new full plan and apply it to remove the old VPC origin and remaining resources.

After deployment, update Twilio's inbound and browser Voice URLs to the CloudFront URL. Conversation Relay must use the `websocket_url` output. Verify the CloudFront `/health` endpoint and report API first; only then perform an explicitly approved controlled voice test. No live AWS changes are made by this repository's tests or deployment workflow.

Terraform uses local state by default. Keep it private and backed up, or configure a secured remote backend for collaboration. See [operations](operations.md) for deployment checks and troubleshooting.
