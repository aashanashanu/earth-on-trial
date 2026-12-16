# EARTH: ON TRIAL

**The trial that changes the judge.**

EARTH: ON TRIAL is a voice-first experience where people defend humanity to VEX-9, a fictional extraterrestrial evaluator. Twilio Conversation Relay powers phone and browser conversations. Amazon Nova 2 Lite supports dialogue and evidence analysis; validated evidence updates a shared, fictional Humanity Report through deterministic application logic. A read-only dashboard presents the report.

## Local quick start

### Requirements

- Node.js 22 or newer and npm.
- AWS, Twilio, and Terraform credentials are not needed to run the dashboard or automated tests.

### Run the app

From the repository root:

```sh
npm ci
cp .env.example .env
```

The example configuration leaves the DynamoDB table names blank, so local report data uses temporary in-memory storage. To use DynamoDB, set all three table names in `.env`; configure the AWS credentials and tables before starting the API.

Start the API:

```sh
npm run dev:api
```

In another terminal, start the dashboard:

```sh
npm run dev:dashboard
```

The API is available at `http://localhost:3000` (`/health` checks liveness); Vite prints the dashboard URL. In local memory mode, report data is temporary and is lost when the API stops.

Run tests and type checks with:

```sh
npm test
npm run typecheck
```

Live voice requires Twilio credentials and a public HTTPS/WSS endpoint. Live dialogue and evidence analysis require AWS credentials and Bedrock model access; configure `AWS_REGION` and use the AWS SDK credential chain (for example, a local profile or IAM role). These calls may incur charges. See [Twilio setup](docs/twilio-setup.md) before configuring live calls.

### Configuration and secrets

The complete standard local environment-variable list is in [.env.example](.env.example). The variables are grouped here by purpose:

- App and public endpoint: `NODE_ENV`, `PORT`, `PUBLIC_BASE_URL`.
- Twilio and browser calling: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID`, `BROWSER_ACCESS_KEY`.
- Bedrock: `AWS_REGION`, `BEDROCK_MODEL_ID`.
- DynamoDB persistence: `DYNAMODB_HUMANITY_STATE_TABLE`, `DYNAMODB_CALLS_TABLE`, `DYNAMODB_EVIDENCE_TABLE`.
- Call safeguards: `MAX_CALL_DURATION_SECONDS` (180 seconds by default), `MAX_CONCURRENT_CALLS` (3 by default).

Keep `.env` local and uncommitted. For AWS, the seven Twilio/browser values above are stored as Systems Manager Parameter Store `SecureString` parameters; their exact names and setup are in [Twilio setup](docs/twilio-setup.md). Terraform supplies internal Lambda settings, including `PUBLIC_WEBSOCKET_URL`, `CALL_END_STATE_MACHINE_ARN`, `RELAY_QUEUE_URL`, `WEBSOCKET_MANAGEMENT_ENDPOINT`, `SSM_SECRETS_PATH`, `SSM_PUBLIC_URL_PARAMETER`, and `SSM_WEBSOCKET_URL_PARAMETER`; do not set these manually.

`PUBLIC_WEBSOCKET_URL` can also be set locally when using a custom relay endpoint; otherwise the local API builds the relay URL from `PUBLIC_BASE_URL`.

## AWS quick start

The optional Terraform deployment provisions a serverless API, relay worker, DynamoDB tables, and dashboard hosting. It can incur AWS charges; Twilio and Bedrock usage are separate. The first plan against an existing deployment may remove EC2, VPC, NAT Gateway, and related resources. Back up Terraform state and report data, inspect every plan action, and do not apply until you understand and approve the changes.

### Requirements

- Node.js 22 or newer and npm.
- Terraform 1.5 or newer.
- AWS CLI credentials authorized to manage the deployment resources.
- Bedrock model access in the selected region for live dialogue and evidence analysis.

Terraform inputs you may customize include `aws_region` (default `us-east-2`), `name` (default `earth-on-trial`), `bedrock_model_id`, `max_call_duration_seconds` (default `180`), `max_concurrent_calls` (default `3`), and the optional `github_oidc_provider_arn` and `github_oidc_subject` for GitHub OIDC deployment. See the [infrastructure guide](docs/infrastructure.md) before changing an existing deployment.

From the repository root, build the Lambda package, initialize Terraform, and review the plan:

```sh
npm ci
npm run package:lambda --workspace=@earth-on-trial/api
terraform -chdir=infrastructure/aws init
terraform -chdir=infrastructure/aws plan
```

Only after reviewing and approving the plan, apply it:

```sh
terraform -chdir=infrastructure/aws apply
```

Then build the dashboard:

```sh
npm run build --workspace=@earth-on-trial/dashboard
```

Publish the dashboard to the Terraform-created bucket and invalidate CloudFront:

```sh
export AWS_REGION=us-east-2 # Use the Terraform aws_region value if different.
aws s3 sync apps/dashboard/dist/ "s3://$(terraform -chdir=infrastructure/aws output -raw dashboard_bucket)/"
aws cloudfront create-invalidation \
  --distribution-id "$(terraform -chdir=infrastructure/aws output -raw distribution_id)" \
  --paths '/*'
```

Configure the seven Twilio/browser `SecureString` values listed in [Twilio setup](docs/twilio-setup.md), then verify the service:

```sh
PUBLIC_URL="$(terraform -chdir=infrastructure/aws output -raw public_url)"
curl -fsS "$PUBLIC_URL/health"
curl -fsS "$PUBLIC_URL/api/report"
```

Set the Twilio phone and browser webhook URLs as described in [Twilio setup](docs/twilio-setup.md). Follow the [AWS infrastructure guide](docs/infrastructure.md) and [operations guide](docs/operations.md) for the full sequence and safety checks.

For automated deploys, configure the GitHub `main` environment and its **variables**. These are configuration values, not application secrets:

| GitHub variable | Value |
| --- | --- |
| `AWS_REGION` | Terraform deployment region |
| `AWS_ROLE_ARN` | `github_deployment_role_arn` output |
| `HTTP_LAMBDA_NAME` | `http_lambda_name` output |
| `WEBSOCKET_LAMBDA_NAME` | `websocket_lambda_name` output |
| `RELAY_WORKER_LAMBDA_NAME` | `relay_worker_lambda_name` output |
| `END_CALL_LAMBDA_NAME` | `end_call_lambda_name` output |
| `DASHBOARD_BUCKET` | `dashboard_bucket` output |
| `DISTRIBUTION_ID` | `distribution_id` output |
| `PUBLIC_URL` | `public_url` output |

The OIDC role is optional and must be provisioned and scoped to the protected `main` environment before using the workflow. Do not put Twilio or browser credentials in GitHub variables. The workflow deploys application code and dashboard assets; it does not apply Terraform.

## Documentation

- [Architecture and data flow](docs/architecture.md) — component interactions, voice/evidence flows, scoring, and reliability boundaries.
- [AWS infrastructure and migration](docs/infrastructure.md) — Terraform resources, cost considerations, migration risks, and AWS architecture.
- [API and integration reference](docs/api.md) — HTTP/WebSocket routes, response shapes, and local API checks.
- [Twilio phone and browser setup](docs/twilio-setup.md) — Twilio Console setup, required credential names, webhook URLs, and controlled testing.
- [Development and testing](docs/development.md) — repository map, local workflow, configuration, and test/build commands.
- [Operations and deployment](docs/operations.md) — deployment checks, troubleshooting, incident response, rollback, and teardown.
- [Security, privacy, and cost controls](docs/security-privacy.md) — trust boundaries, data retention, secret handling, and current limitations.
- [Product requirements](docs/product-requirements.md) — intended user experience, functional requirements, privacy constraints, and acceptance criteria.
