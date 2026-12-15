# EARTH: ON TRIAL

The trial that changes the judge.

EARTH: ON TRIAL is a voice-first experience in which callers defend humanity before VEX-9, a fictional extraterrestrial evaluator. The repository includes the Conversation Relay integration, Bedrock dialogue and evidence paths, deterministic evidence scoring, an optional DynamoDB repository, and a read-only Humanity Report dashboard.

Both dialogue and evidence evaluation use Amazon Nova 2 Lite on Amazon Bedrock. Evaluator responses are parsed and validated in application code because Nova 2 Lite does not support Bedrock's enforced structured outputs. Live Twilio and Bedrock behavior, DynamoDB persistence, and paid-service costs remain unverified until explicitly approved tests are run.

## Documentation

- [Architecture and data flow](docs/architecture.md)
- [AWS infrastructure](docs/infrastructure.md)
- [API and integration reference](docs/api.md)
- [Twilio phone and browser setup](docs/twilio-setup.md)
- [Development and testing](docs/development.md)
- [Operations and deployment](docs/operations.md)
- [Security, privacy, and cost controls](docs/security-privacy.md)
- [Product requirements](Project_Requirement_Doccument.md) and [implementation plan](plan.md)

## Phase 1: local project foundation

### Requirements

- Node.js 22 or newer and npm.
- No Twilio, model-provider, hosting, or AWS credentials are needed to run local tests. Live voice calls require Twilio configuration; model dialogue additionally requires AWS credentials and Bedrock model access.

### Run locally

```sh
npm install
cp .env.example .env
npm run dev:api
```

In another terminal:

```sh
npm run dev:dashboard
```

The API listens on `http://localhost:3000`; check `http://localhost:3000/health`. Vite prints the dashboard URL when it starts.

For Bedrock integration, `.env` provides `AWS_REGION` and `BEDROCK_MODEL_ID`. Choose an inference profile supported in the region (for example, `us.amazon.nova-2-lite-v1:0` for US geographic cross-region inference) and use the AWS SDK credential chain with a local profile or IAM role. Check [model availability and routing](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) and [pricing](https://aws.amazon.com/bedrock/pricing/) before enabling live model calls.

Run the API test and type checks with:

```sh
npm test
npm run typecheck
```

## Phase 2: Conversation Relay voice spike

Conversation Relay is the permanent Twilio voice selection. It supports a direct Node.js/TypeScript integration, inbound phone calls and browser calls, and interruption and turn-state events over a WebSocket. Twilio Agent Connect was considered from documentation but was not prototyped.

For the full Twilio Console, AWS secret, and testing setup, see [Twilio setup](docs/twilio-setup.md).

The implementation is credential-free until a live call is configured. Set the following variables in `.env` for live testing:

```text
PUBLIC_BASE_URL=https://your-public-https-host
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_API_KEY_SID=
TWILIO_API_KEY_SECRET=
TWILIO_TWIML_APP_SID=
TWILIO_PHONE_NUMBER=
DEMO_ACCESS_KEY=
MAX_CALL_DURATION_SECONDS=240
MAX_CONCURRENT_CALLS=3
```

Configure the Twilio number's Voice URL to `https://your-public-https-host/voice/inbound` and the TwiML App Voice URL to `https://your-public-https-host/voice/browser`, both using POST. The API also exposes `/voice/status` and the signed `/voice/relay` WebSocket. Set `TWILIO_PHONE_NUMBER` to the number's E.164 value. Browser access is limited to the configured TwiML App; the token endpoint never accepts an arbitrary outbound phone number.

Set `DEMO_ACCESS_KEY` to a strong, randomly generated secret even for local or tunneled development; browser token issuance is disabled without it. The token endpoint allows 10 requests per minute per API process, shared by all clients and including rejected attempts. Excess requests receive HTTP 429 and a `Retry-After` header. This temporary spike limit does not trust forwarded IP headers and can be exhausted by any client. It resets on restart and is not shared across instances.

For the approved single-process demo, `MAX_CALL_DURATION_SECONDS=240` and `MAX_CONCURRENT_CALLS=3` limit admitted phone and browser sessions together. The API refuses calls when the limits or Twilio account credentials are missing or invalid. Each issued browser identity may admit only one call; retries for the same active call are idempotent. At the deadline, measured from the incoming voice webhook, the API requests that Twilio end the call. It retries failures and retains the slot until a terminal status is confirmed. On a graceful SIGINT or SIGTERM, it attempts to end active calls.

These are **best-effort controls, not a hard spend ceiling**. Twilio receives a call before the webhook can reject it, so even rejected or reused-token attempts may incur charges. A failed Twilio API request or a crashed, restarted, or second API process can defeat the duration or concurrency limits; in-memory state is not recovered across restarts. Monitor Twilio usage and configure provider-side usage alerts or circuit breakers before any live testing. Do not expose this spike publicly until independent cost controls and restart/multi-instance recovery are in place. Live call behavior remains unverified.

To start local development:

```sh
npm run dev:api
npm run dev:dashboard
```

The local API is available at `http://localhost:3000`. Use an HTTPS/WSS tunnel with `PUBLIC_BASE_URL` set to the public base URL before configuring Twilio. Browser calling requires Twilio credentials. Live conversation turns invoke Bedrock when configured and may incur charges; do not make live model calls without checking rates and obtaining approval.

## Phase 3: VEX-9 conversation

The Conversation Relay WebSocket uses a deterministic per-call selection from three curated experiments and sends completed caller turns to Amazon Nova 2 Lite with `ConverseStream`. The greeting introduces humanity's review, followed by a simple experiment-specific question. VEX-9 asks one focused question at a time and keeps following up until the call nears its time limit. Conversation Relay's turn detection allows callers to pause; during the last 45 seconds (or a shorter window for shorter calls) VEX-9 closes after the next completed answer, with a fallback goodbye 12 seconds before the guard deadline. A long answer may still be interrupted by this safety deadline. Dialogue cannot change report scores. Recent turns are kept in memory only, bounded to eight messages and 1,200 characters per message. Model output is capped at 160 tokens and 1,200 characters; a timeout and one bounded retry protect the live turn. Interruptions and WebSocket disconnects abort the active request. Silence prompts and model failures have explicit responses.

Set `AWS_REGION` and `BEDROCK_MODEL_ID` in `.env`, and configure credentials through the AWS SDK default credential chain. Select an inference profile available to your account and region. Do not enable live Bedrock calls until you have checked current pricing and approved the spend. Local tests use mocked model streams and make no AWS requests.

The application does not persist or log caller transcripts. The selected experiment and recent conversation are process memory only and are discarded when the Relay session closes. Phase 3's offline implementation is covered by API tests; live model quality, latency, and cost are not yet verified.

## Phase 4: evidence and belief engine

Only completed caller turns with at least 15 characters and three words are sent to the separate evaluator; recognized prompt-injection requests are excluded. The evaluator is asked for one JSON object with an experiment-matched category and bounded fields. The API validates every required field, rejects extra fields and score proposals, and makes at most one constrained repair request. Invalid output produces no evidence or score update.

The deterministic engine starts from fictional indicators of 42 for humanity and 91 for the evaluator. Per evidence item, humanity changes by symmetric rounding of `3 * argumentQuality`; evaluator confidence changes by symmetric rounding of `-3 * confidenceInAssessment` only when an anomaly is detected. Each actual change is clamped to at most three points in either direction and scores remain in the 0–100 range. Verdicts are `HUMANITY_PRESERVED` at humanity confidence 70 or higher, `EXTINCTION_RECOMMENDED` at 20 or lower while evaluator confidence is at least 80, and `UNDER_REVIEW` otherwise. These narrative rules are deterministic and are not model-generated.

Evidence IDs are derived from a hashed call ID and turn index. The evaluator's short argument summary, counterargument, anomaly note, score deltas, before/after values, and timestamp form the audit record; full caller turns, raw audio, caller numbers, and unredacted credentials are not persisted.

## Phase 5: report persistence

The API uses DynamoDB when all three table names are configured:

```text
DYNAMODB_HUMANITY_STATE_TABLE=
DYNAMODB_CALLS_TABLE=
DYNAMODB_EVIDENCE_TABLE=
```

Each table must have a string partition key named `pk`; enable DynamoDB TTL on the numeric epoch-seconds attribute `expiresAt` for all three tables. The API filters expired rows before reads even while DynamoDB TTL deletion is pending, rebuilds indicators from retained evidence, and returns to the fictional baseline when none remains. Evidence commits use a DynamoDB transaction with a conditional evidence insert and report-version check; concurrent conflicts are recalculated and retried. Call and evidence identifiers use hashed Twilio call IDs, and call summaries contain only short evaluator-generated summaries.

Without table names, non-production runs use an explicitly labeled in-memory repository. It supports local development and tests but is not durable, shared, or recoverable after an API restart; production startup fails if DynamoDB tables are not configured. DynamoDB reads currently scan the small MVP tables to rebuild TTL-filtered state, so monitor read capacity and costs before using it with larger datasets or frequent polling. The optional Terraform deployment below provisions these tables.

The read-only API exposes `GET /api/report` and `GET /api/report/evidence?limit=20`. Responses omit call identifiers and caller phone numbers. The API does not expose a reset endpoint.

## Phase 6: Humanity Report dashboard

The dashboard uses an approved original alien-review-console layout with verdict, paired confidence indicators, trial totals, latest evidence and VEX-9 note, and a newest-first counterargument/anomaly timeline. The browser-call control includes in-call volume and hang-up controls. It polls the combined report snapshot every 10 seconds, refreshes after a browser call, and offers manual refresh. Evidence processing can finish after the call ends. Loading, empty, unavailable, stale, and in-memory storage states are shown distinctly; no caller identity, admin control, or credential is displayed.

The implementation and offline tests are complete for Phases 4–6. The DynamoDB adapter still needs validation against configured tables, including TTL settings and concurrent live writes. Any AWS table reads/writes or model calls may incur charges; do not configure live resources or make live invocations without checking current prices and getting approval.

## Optional hackathon deployment on AWS

The modular Terraform configuration in `infrastructure/aws` creates a CloudFront HTTPS URL, a private S3 dashboard, one EC2 API instance in a private subnet, three DynamoDB tables with TTL, and an ECR repository. See the [module and state-migration guide](docs/infrastructure.md#terraform-modules) when upgrading an existing deployment. CloudFront uses a VPC origin for the API, including its WebSocket route. **The CloudFront-to-EC2 hop uses unencrypted HTTP within the private network**, not end-to-end TLS. The origin security group permits the CloudFront managed prefix list, not just this distribution.

This is a single-instance demonstration, not a production or high-availability deployment. A NAT gateway provides outbound access to Twilio and AWS and incurs hourly and data-processing charges even when idle. EC2, public IP, EBS, CloudFront, S3, ECR, CloudWatch, DynamoDB, Bedrock, and Twilio may also incur charges. Estimate costs for the selected region, set AWS and Twilio billing alerts, and get approval **before** applying. Alerts are not spending caps. Do not expose voice publicly until the independent cost controls and recovery described above are in place.

Prerequisites: Terraform 1.5+, AWS CLI credentials authorized to create the resources, Node.js 22+, and Docker with an active daemon and `linux/amd64` build support. The default region is `us-east-2`, with the US Nova 2 Lite inference profile; verify Bedrock model access and regional availability. Other regions must support CloudFront VPC origins. The instance is x86_64. Terraform uses local state by default; keep it private and backed up, or configure a secured remote backend for collaboration. Never put secrets in Terraform variables or state.

After cost approval:

1. Initialize, review the plan, and apply. These commands create billable resources:

   ```sh
   cd infrastructure/aws
   terraform init
   terraform plan
   terraform apply
   ```

   Set optional variables such as `aws_region`, `name`, and `bedrock_model_id` using Terraform's normal variable mechanisms. The URL and resource names are available via `terraform output`.

2. From the repository root, build and push the API image, then upload the dashboard. The EC2 service retries until the image and CloudFront URL exist. Replace the region below if changed.

   ```sh
   cd ../..
   export AWS_REGION=us-east-2
   export API_REPOSITORY="$(terraform -chdir=infrastructure/aws output -raw api_repository_url)"
   export REGISTRY="${API_REPOSITORY%%/*}"
   aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
   docker build --platform linux/amd64 -t "$API_REPOSITORY:latest" .
   docker push "$API_REPOSITORY:latest"
   npm run build --workspace=@earth-on-trial/dashboard
   aws s3 sync apps/dashboard/dist/ "s3://$(terraform -chdir=infrastructure/aws output -raw dashboard_bucket)/"
   aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=infrastructure/aws output -raw distribution_id)" --paths '/*'
   ```

   Check `/health` and `/api/report` on the `public_url` output once CloudFront and the API are ready. The initial API start can take several minutes; inspect `/var/log/cloud-init-output.log`, `journalctl -u earth-api`, or the `/<name>/api` CloudWatch log group if it fails. Use Systems Manager Session Manager to reach the private instance; no SSH port is exposed.

3. Before approved voice testing, create **SecureString** parameters in Systems Manager Parameter Store under the prefix shown by `terraform output -raw secret_parameter_prefix`. Use the names `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID`, and `DEMO_ACCESS_KEY`, as applicable. Use the default AWS-managed SSM KMS key; values must be single-line. Enter secrets through the AWS console rather than shell history, and restrict who can read them. They are fetched on service start and stored in a root-only file under `/run` on the instance, not in Terraform state. Restart the service through Session Manager after adding or rotating parameters:

   ```sh
   aws ssm send-command --region "$AWS_REGION" --instance-ids "$(terraform -chdir=infrastructure/aws output -raw api_instance_id)" --document-name AWS-RunShellScript --parameters 'commands=["systemctl restart earth-api"]'
   ```

   Configure Twilio's voice URLs as described in Phase 2, using the CloudFront URL. The best-effort call limits default to 240 seconds and three concurrent calls. A restart loses active call state. The API cannot protect against charges from calls that reach Twilio before rejection.

For an API update, rebuild and push `:latest` and restart the service using the command above; restarting during calls interrupts them. For a dashboard update, rebuild, sync, and invalidate as above. Check CloudWatch and Systems Manager command status for errors.

### Automatic GitHub deployment

The GitHub Actions workflow deploys pushes to `main` and can also be started manually from `main`. It tests and builds the application, pushes the API image to ECR, restarts the single instance, checks `/health`, uploads the dashboard, and waits for CloudFront invalidation. It does **not** apply Terraform. Every deployment restarts the API and can interrupt calls or lose in-memory call state. Protect `main` and restrict who can change workflows and repository variables: the deployment role can run commands on the API instance.

After approving costs and provisioning the infrastructure:

1. In GitHub, configure the `main` environment's deployment branch policy to allow only the `main` branch. The OIDC environment subject does not include the branch, so this restriction protects the AWS role even if another workflow uses the environment.
2. In AWS IAM, use the existing GitHub OIDC identity provider if present, or create one with provider URL `https://token.actions.githubusercontent.com` and audience `sts.amazonaws.com`. Set Terraform's `github_oidc_provider_arn` variable to that provider's ARN and review/apply the updated plan. Keep this value configured for subsequent Terraform runs (for example, in the ignored `terraform.tfvars` file), or Terraform will plan to remove the role. Terraform creates a deployment role scoped to this repository's `main` environment and these deployment resources. The default trust subject uses this repository's immutable GitHub owner and repository IDs; if GitHub emits the name-based subject, set `github_oidc_subject` to `repo:aashanashanu/earth-on-trial:environment:main` instead. Do not use a wildcard.

   If an existing deployment fails at **Assume AWS deployment role** with `Not authorized to perform sts:AssumeRoleWithWebIdentity`, its IAM role may still trust the former branch subject rather than this workflow's `main` environment subject. From the repository root, initialize and review only the deployment-role module:

   ```sh
   terraform -chdir=infrastructure/aws init
   terraform -chdir=infrastructure/aws plan -target=module.github_deploy
   ```

   Confirm the plan updates the role's OIDC trust subject to the configured `main` environment subject and does not replace unrelated resources, then apply that targeted change:

   ```sh
   terraform -chdir=infrastructure/aws apply -target=module.github_deploy
   ```

   Keep `github_oidc_provider_arn` configured for this apply. Restrict the GitHub `main` environment to the `main` branch before deploying. Do not retry the workflow until the trust-policy update succeeds.
3. In GitHub **Settings → Environments → main → Environment variables**, add the following variables (repository Actions variables also work). Use Terraform outputs from `infrastructure/aws`; `AWS_REGION` must match the Terraform region.

   | GitHub variable | Value |
   | --- | --- |
   | `AWS_REGION` | AWS region, for example `us-east-2` |
   | `AWS_ROLE_ARN` | `github_deployment_role_arn` output |
   | `API_REPOSITORY` | `api_repository_url` output |
   | `DASHBOARD_BUCKET` | `dashboard_bucket` output |
   | `DISTRIBUTION_ID` | `distribution_id` output |
   | `API_INSTANCE_ID` | `api_instance_id` output |
   | `PUBLIC_URL` | `public_url` output, without a trailing slash |

No long-lived AWS keys or Twilio secrets belong in GitHub variables. Until the role and variables are configured, deployment runs fail with a configuration error; after setup, start the workflow manually or push to `main`. Check the Actions run for deployment errors. GitHub Actions and AWS usage may incur charges.

When finished, back up any data you need and run `terraform destroy` from `infrastructure/aws`. Terraform will not delete a non-empty dashboard bucket or ECR repository automatically; empty those specific resources first if their contents can be discarded. Destroying the DynamoDB tables permanently deletes report data. Delete separately created secret parameters and review remaining billable resources and logs afterwards.

### MVP boundary and acceptance criteria

The initial implementation is limited to one VEX-9 persona, a Twilio voice experience, three curated experiments, validated evidence, deterministic fictional belief updates, a shared report, and a read-only React dashboard. User accounts, multiple personas, multiplayer, 3D, extensive analytics, raw audio storage, and unrestricted agent tools are out of scope.

The MVP is accepted when a judge can complete a short phone or browser voice exchange; a meaningful completed turn produces validated evidence and a bounded report update; the shared report persists and is reflected by the dashboard; and setup, tests, privacy, and cost controls are documented.

### Spending, privacy, and retention

Local setup and tests must not make paid service calls or provision cloud resources. Obtain explicit approval before any potentially billable Twilio, model, hosting, or AWS use. Never commit credentials. The application must not retain raw audio, full transcripts, caller phone numbers, or credentials; persisted report, call-summary, and evidence data must expire after 30 days.

### Public privacy and deletion

The voice experience is a fictional trial. It must not be used to collect private information. The API intentionally stores hashed call IDs, short evidence summaries, report scores, and timestamps only. Raw audio, full transcripts, caller phone numbers, and credentials are not persisted. Data expires after 30 days; DynamoDB TTL is asynchronous, and application reads also exclude expired records.

Publish the repository/project contact address before public deployment. For a deletion request, provide only an identifier or timing needed for an operator to locate the hashed call record; do not send transcripts or secrets. The operator deletes matching call and evidence records or tears down the data tables for a complete deployment purge. Twilio, Bedrock, AWS, backup, and infrastructure logs may have separate retention periods and require provider-side deletion.

### Submission package

Use [docs/submission.md](docs/submission.md) for the Devpost submission checklist and demo rehearsal. It covers repository visibility, judge access, the sub-three-minute video, a live evidence/dashboard update, current official rules, and known limitations.

## Phased implementation

1. **Foundation (complete):** reproducible TypeScript API and React app, environment template, secret-safe ignore rules, and a local no-spend workflow.
2. **Voice spike:** prove a minimal Conversation Relay call over both access paths.
3. **VEX-9 conversation:** persona, experiment selection, and robust voice turn handling.
4. **Evidence and belief engine:** validated evaluator output and deterministic, tested updates.
5. **Persistence:** shared storage with idempotency and 30-day expiration.
6. **Humanity Report UI:** read-only dashboard after the voice/evidence path works.
7. **Hardening and deployment:** approved-cost controls, security, and end-to-end checks.
8. **Submission:** setup, demo, and judge-access checklist.