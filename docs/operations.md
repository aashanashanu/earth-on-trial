# Operations and deployment

This runbook describes the serverless Terraform configuration; it is not evidence that the stack is live. Obtain approval before provisioning resources or making live Twilio or Bedrock calls. See the [README AWS quick start](../README.md#aws-quick-start) and [infrastructure guide](infrastructure.md).

## Pre-deployment checklist

1. Build the Lambda package before planning: `npm run package:lambda --workspace=@earth-on-trial/api`.
2. Back up Terraform state and report data. Review the plan carefully, especially removals of the previous EC2, VPC, NAT Gateway, and ECR resources.
3. Check current AWS, Bedrock, and Twilio pricing. Set billing alerts and call limits; alerts are not hard spending caps.
4. Configure Standard `SecureString` parameters in Parameter Store. Never commit secrets or place them in Terraform variables/state.
5. Restrict the GitHub `main` environment to the `main` branch before enabling the optional OIDC deployment role, and configure its required variables from the [README AWS quick start](../README.md#aws-quick-start).

## Deployment and verification

After an approved apply, configure Twilio's phone number and browser TwiML App HTTP webhooks with the CloudFront `public_url`. Set the Conversation Relay WSS URL to the separate `websocket_url` output.

The GitHub workflow tests and packages the API, updates Lambda code, publishes dashboard assets to S3, checks the public `/health` endpoint, and invalidates CloudFront. It does not apply Terraform. Runs are serialized, but a code update can affect active calls; schedule deployments when no call is in progress.

After deployment:

1. Check the GitHub Actions run and Lambda function update status.
2. Open the CloudFront URL; check `/health`, `/api/report`, and the dashboard. Health confirms only that the HTTP Lambda path responds.
3. Check CloudWatch logs for the HTTP, WebSocket, and relay-worker functions.
4. Only with explicit approval, make controlled phone and browser calls. Verify call admission, WebSocket connection, ordered message processing, interruptions, call end, evidence updates, and usage/cost monitoring. Offline tests do not validate the live Twilio, API Gateway, SQS, Bedrock, or DynamoDB path.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| GitHub run fails configuration check | Set all `main` environment variables from Terraform outputs and the AWS region; configure the optional GitHub OIDC role. |
| OIDC assume-role failure (`Not authorized to perform sts:AssumeRoleWithWebIdentity`) | Check provider ARN, audience, role ARN, exact repository/`main` subject, and the GitHub environment branch restriction. Do not weaken trust with wildcards. |
| CloudFront returns 502 or `/health` fails | Check the HTTP API integration, Lambda permissions, deployed function code, function timeout, and Lambda logs. |
| Twilio rejects the webhook or WebSocket | Verify the exact CloudFront HTTP URL, separate API Gateway `websocket_url`, POST method, signature/auth token, and Twilio callback configuration. |
| WebSocket connects but no response arrives | Check the WebSocket Lambda logs, SQS FIFO queue and dead-letter queue, event-source mapping, relay-worker concurrency/timeouts, and API Gateway Management API permissions. |
| `/health` works but report returns 503 | Check DynamoDB table names and permissions, region, and table availability. Health does not validate the repository. |
| Browser token returns 403, 429, or 503 | Check the browser access key, rate limits, required Twilio parameters, and call-admission state. Do not share the key in logs. |
| No evidence or model error | Check a meaningful completed turn, Bedrock model access and region, evaluation/validation logs, and repository health. Invalid evaluator output intentionally produces no update. |
| Relay messages are in the dead-letter queue | Inspect the Lambda error and queue receive count without copying caller data or secrets into tickets; after correcting the cause, replay only messages that are safe and still relevant. |

Lambda logs are configured for seven-day retention. Treat log output as potentially sensitive and avoid including credentials, full caller turns, or phone numbers.

## Stop, recover, and tear down

- For unexpected usage, disable the relevant Twilio call paths or API Gateway routes, and reduce Lambda reserved concurrency if needed. Check active calls and usage directly with Twilio; disabling a route does not guarantee that already connected calls end.
- For an application rollback, redeploy a previously approved Lambda package through the protected GitHub environment. Verify HTTP and WebSocket functions and the dashboard before resuming calls.
- Before teardown, back up needed report data and coordinate with users. Review `terraform plan -destroy`; the S3 dashboard bucket must be emptied separately. Destroying the DynamoDB tables permanently deletes report data. Separately created SSM secrets under `/secrets/` need deliberate cleanup.
- For privacy/deletion requests, locate the call by a supplied hashed identifier or coordinated timeframe, delete matching call/evidence/session records as appropriate, and check Twilio, Bedrock, backups, and logs separately. Do not ask callers to send transcripts or secrets.
