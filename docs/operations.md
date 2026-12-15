# Operations and deployment

This is a runbook for the configured single-instance deployment, not evidence that it is live. Obtain approval before provisioning or making billable provider calls. See the [README deployment procedure](../README.md#optional-hackathon-deployment-on-aws) for exact Terraform, container, dashboard, secret, and GitHub variable setup commands.

## Pre-deployment checklist

1. Estimate EC2, NAT gateway, public IP, EBS, CloudFront, S3, ECR, CloudWatch, DynamoDB, Bedrock, Twilio, and transfer charges. Configure and monitor AWS and Twilio alerts. Alerts are not hard caps.
2. Review the Terraform plan, region/model access, state storage and AWS IAM permissions. A NAT gateway incurs charges even while the app is idle.
3. Provision the stack only after approval. Build and push the API image and upload the dashboard as described in the README. Create the required SSM SecureString values separately.
4. Configure the Twilio number and TwiML App using the CloudFront HTTPS URL. Verify `PUBLIC_BASE_URL` matches that URL exactly. Do not expose voice publicly until independent cost controls and crash/restart recovery are in place.
5. To enable automatic deployment, restrict the `main` GitHub environment to the `main` branch, configure the GitHub OIDC provider and deployment role, then set the environment or repository variables listed in the [GitHub deployment setup](../README.md#automatic-github-deployment). The workflow fails its configuration check until the variables exist; it does not apply Terraform.

## Deployment and verification

Pushes to `main` and manually dispatched runs on `main` run tests and type checks, build the dashboard, assume the deployment role, push SHA and `latest` API images, restart the EC2 service via Systems Manager, check `/health`, upload the dashboard, and invalidate CloudFront. Runs are serialized. A restart can interrupt calls and erase in-memory call state.

After an approved deployment:

1. Check the GitHub Actions run and Systems Manager command status, then open the CloudFront URL.
2. Check `/health` and `/api/report`. A successful health response only verifies the API process; confirm `storageMode` is `dynamodb` and the report is available separately.
3. Check that the dashboard loads and shows the same report. After an upload, allow the CloudFront invalidation to complete.
4. Only with explicit approval, perform controlled phone and browser calls, interruption/end tests, report updates, TTL/concurrency checks, and cost/latency monitoring. Do not record a gate as passed based solely on offline tests.

## Troubleshooting

| Symptom | Checks |
| --- | --- |
| GitHub run fails configuration check | Set all `main` environment or repository variables from Terraform outputs and region; configure the optional GitHub OIDC role. Check the run's first failed step. |
| OIDC assume-role failure (`Not authorized to perform sts:AssumeRoleWithWebIdentity`) | Check the provider ARN, audience, role ARN, and exact repository/`main` environment subject. Existing roles may still trust the former branch subject; review and apply the targeted `module.github_deploy` Terraform update described in [GitHub deployment setup](../README.md#automatic-github-deployment). Do not weaken the trust with wildcards. |
| CloudFront 502 or API unavailable | Check that the EC2 instance is running, VPC origin is deployed, security group and NAT routes are intact, the ECR image exists, and the systemd service started. |
| Service retries or fails startup | Via Session Manager, inspect `/var/log/cloud-init-output.log`, `journalctl -u earth-api`, and the API CloudWatch log group. Check the URL parameter, image, secrets, network, and instance IAM permissions. Avoid copying secrets into logs or tickets. |
| `/health` works but report returns 503 | Check DynamoDB table names, IAM access, region, and table availability. Health does not validate the repository. |
| Dashboard shows old content | Confirm S3 sync and completed CloudFront invalidation; check the browser's network response. |
| Browser token returns 403, 429, or 503 | Check the demo key, shared per-process rate limit, required Twilio credentials, and guard settings. Do not share the key in logs. |
| Twilio webhook or relay is rejected | Check the exact public URL, webhook method and form content type, Twilio signature/auth token, and WSS route. |
| Relay returns HTTP 500 with `socket.close is not a function` | Deploy an API version that registers the relay route after the WebSocket plugin, then verify the public WSS upgrade. |
| No evidence or model error | Check a meaningful completed turn, Bedrock model access and region, evaluation/validation logs, and repository health. Evidence validation errors include a safe `validationReason` without caller text. A dialogue `ValidationException` saying the conversation must start with a user message means an outdated API is sending assistant-first history; deploy the current API. Invalid evaluator output intentionally produces no update. Past failed turns cannot be replayed because full transcripts are not retained. |

CloudWatch application logs are configured for seven days; other AWS and Twilio logs or provider data have their own settings. Treat logs and diagnostic output as potentially sensitive.

## Stop, recover, and tear down

- For unexpected usage or abuse, immediately restrict or disable the relevant Twilio call paths using provider controls, and stop the API service via Session Manager. Check active calls and usage directly with Twilio; stopping the process does not guarantee that calls end or charges stop. Prevent automatic deployments from restarting the service while responding.
- Restore a known-good API image by deliberately retagging/re-pushing it as `latest` and restarting the instance service; restore a dashboard build and invalidate CloudFront. Verify both before resuming calls. GitHub pushes also retain SHA tags, subject to ECR retention and cleanup.
- Before teardown, back up needed report data and coordinate with users. Follow the README destroy instructions: DynamoDB data is deleted, and the non-empty S3 bucket, ECR images, and separately created SSM secrets require explicit cleanup. Review remaining AWS and Twilio resources and charges afterwards.
- For a privacy/deletion request, locate the call by a supplied hashed identifier or coordinated timeframe, delete matching call/evidence rows and report state as appropriate, and check Twilio, Bedrock, backup, and log retention separately. Do not ask callers to send transcripts or secrets. Do not bypass application or provider deletion controls or share the requester's information in tickets or logs.
