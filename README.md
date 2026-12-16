# EARTH: ON TRIAL

The trial that changes the judge.

EARTH: ON TRIAL is a voice-first experience in which callers defend humanity before VEX-9, a fictional extraterrestrial evaluator. The repository includes the Conversation Relay integration, Bedrock dialogue and evidence paths, deterministic evidence scoring, an optional DynamoDB repository, and a read-only Humanity Report dashboard.

Both dialogue and evidence evaluation use Amazon Nova 2 Lite on Amazon Bedrock. Evaluator responses are parsed and validated in application code because Nova 2 Lite does not support Bedrock's enforced structured outputs. The project owner confirms live provider behavior and public call access are working. This repository does not include independent verification logs; persistence, recovery, and actual service costs should be assessed separately.

## Documentation

- [Architecture and data flow](docs/architecture.md)
- [AWS infrastructure](docs/infrastructure.md)
- [API and integration reference](docs/api.md)
- [Twilio phone and browser setup](docs/twilio-setup.md)
- [Development and testing](docs/development.md)
- [Operations and deployment](docs/operations.md)
- [Security, privacy, and cost controls](docs/security-privacy.md)
- [Product requirements](docs/product-requirements.md)
- [Judge guide and readiness checklist](docs/judge-guide.md)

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
BROWSER_ACCESS_KEY=
MAX_CALL_DURATION_SECONDS=180
MAX_CONCURRENT_CALLS=3
```

Configure the Twilio number's Voice URL to `https://your-public-https-host/voice/inbound` and the TwiML App Voice URL to `https://your-public-https-host/voice/browser`, both using POST. The API also exposes `/voice/status` and the signed `/voice/relay` WebSocket. Set `TWILIO_PHONE_NUMBER` to the number's E.164 value. Browser access is limited to the configured TwiML App; the token endpoint never accepts an arbitrary outbound phone number.

Set `BROWSER_ACCESS_KEY` to a strong, randomly generated secret even for local or tunneled development; browser token issuance is disabled without it. The local token endpoint allows 10 requests per minute per API process, shared by all clients and including rejected attempts. The serverless handler uses a DynamoDB-backed limit. Excess requests receive HTTP 429 and a `Retry-After` header. These limits can be exhausted by clients and are not a hard spend ceiling.

For the single-process configuration, `MAX_CALL_DURATION_SECONDS=180` and `MAX_CONCURRENT_CALLS=3` limit admitted phone and browser sessions together. The API refuses calls when the limits or Twilio account credentials are missing or invalid. Each issued browser identity may admit only one call; retries for the same active call are idempotent. At the deadline, measured from the incoming voice webhook, the API requests that Twilio end the call. It retries failures and retains the slot until a terminal status is confirmed. On a graceful SIGINT or SIGTERM, it attempts to end active calls.

These are **best-effort controls, not a hard spend ceiling**. Twilio receives a call before the webhook can reject it, so even rejected or reused-token attempts may incur charges. The local API keeps its call guard in process memory, so a restart loses active state; the serverless deployment uses atomic DynamoDB reservations and a Step Functions deadline workflow, but AWS or Twilio failures can still incur charges. Monitor Twilio usage and configure provider-side alerts. The project owner has confirmed live calls are working; this is not an independent reliability or cost assessment.

To start local development:

```sh
npm run dev:api
npm run dev:dashboard
```

The local API is available at `http://localhost:3000`. Use an HTTPS/WSS tunnel with `PUBLIC_BASE_URL` set to the public base URL before configuring Twilio. Browser calling requires Twilio credentials. Live conversation turns invoke Bedrock when configured and may incur charges; check rates and obtain approval before making additional live model calls.

## Phase 3: VEX-9 conversation

The Conversation Relay WebSocket uses a deterministic per-call selection from three curated experiments and sends completed caller turns to Amazon Nova 2 Lite with `ConverseStream`. The greeting introduces humanity's review, followed by a simple experiment-specific question. VEX-9 asks one focused question at a time and keeps following up until the call nears its time limit. Conversation Relay's turn detection allows callers to pause; during the last 45 seconds (or a shorter window for shorter calls) VEX-9 closes after the next completed answer, with a fallback goodbye 15 seconds before the guard deadline. Serverless relay turns recheck the remaining time and send an explicit end event after the goodbye, since Lambda cannot preserve in-process timers between invocations. A long answer may still be interrupted by this safety deadline. Dialogue cannot change report scores. Recent turns are bounded to eight messages and 1,200 characters per message; local runs keep them in memory, while the serverless deployment temporarily stores active-call context in DynamoDB and explicitly deletes it on disconnect and at the call deadline. Model output is capped at 160 tokens and 1,200 characters; a timeout and one bounded retry protect the live turn. Interruptions and WebSocket disconnects abort the active request. Local silence prompts use in-process timers; Lambda cannot preserve those timers between invocations.

Set `AWS_REGION` and `BEDROCK_MODEL_ID` in `.env`, and configure credentials through the AWS SDK default credential chain. Select an inference profile available to your account and region. Check current pricing and approve the spend before live Bedrock calls. Local tests use mocked model streams and make no AWS requests.

The application does not persist or log full caller transcripts. In the AWS serverless deployment, bounded dialogue context is stored only for the active call and explicitly deleted on disconnect or at the deadline. DynamoDB TTL is set as a fallback for the deadline plus five minutes, but AWS TTL cleanup is asynchronous and does not guarantee physical deletion within that interval. A raw Twilio CallSid is retained only in transient call-control state until the call is confirmed terminal; the workflow input and report records use a hash. Phase 3's offline implementation is covered by API tests. The project owner confirms live calls work; measured model quality, latency, and cost are not recorded here.

## Phase 4: evidence and belief engine

Only completed caller turns with at least 15 characters and three words are sent to the separate evaluator; recognized prompt-injection requests are excluded. The evaluator is asked for one JSON object with an experiment-matched category and bounded fields. The API validates every required field, rejects extra fields and score proposals, and makes at most one constrained repair request. Invalid output produces no evidence or score update.

The deterministic engine starts from fictional indicators of 10 for humanity and 91 for the evaluator. Per evidence item, humanity changes by symmetric rounding of `3 * argumentQuality`; evaluator confidence changes by symmetric rounding of `-3 * confidenceInAssessment` only when an anomaly is detected. Each actual change is clamped to at most three points in either direction and scores remain in the 0–100 range. Verdicts are `HUMANITY_PRESERVED` at humanity confidence 70 or higher, `EXTINCTION_RECOMMENDED` at 20 or lower while evaluator confidence is at least 80, and `UNDER_REVIEW` otherwise. These narrative rules are deterministic and are not model-generated.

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

## Optional AWS serverless deployment

The Terraform configuration in `infrastructure/aws` uses Lambda, API Gateway HTTP and WebSocket APIs, an SQS FIFO relay queue, DynamoDB on-demand tables, Bedrock, S3, CloudFront, and Systems Manager Parameter Store. It removes the always-on EC2 instance and NAT Gateway. See the [serverless architecture and migration guide](docs/infrastructure.md).

This design is usage-based, not guaranteed to have zero idle cost: stored objects, retained logs, data transfer, and service requests can still be billed. Bedrock and Twilio usage are separate variable costs. Check current prices, configure AWS and Twilio alerts, and get approval **before** provisioning or making live calls. Alerts are not hard spending caps.

Prerequisites: Terraform 1.5+, AWS CLI credentials authorized to create the resources, Node.js 22+, and a supported Bedrock region/model. The default is `us-east-2` and the US Nova 2 Lite inference profile. Terraform uses local state by default; keep it private and backed up, or configure a secured remote backend. Never put secrets in Terraform variables or state.

**Existing deployment migration:** the plan is expected to remove the EC2 instance, VPC, NAT Gateway, EIP, ECR repository, and related IAM resources. Back up Terraform state and report data, build the Lambda package, and carefully review every plan action before applying. Do not apply if the plan unexpectedly replaces or deletes the report tables, dashboard bucket, or other data you need.

After cost approval:

1. From the repository root, install dependencies and build the Lambda package, then initialize and review Terraform. The ZIP package is required for Terraform to create Lambda functions.

   ```sh
   npm ci
   npm run package:lambda --workspace=@earth-on-trial/api
   terraform -chdir=infrastructure/aws init
   terraform -chdir=infrastructure/aws plan
   ```

   Set optional variables such as `aws_region`, `name`, and `bedrock_model_id` using Terraform's normal variable mechanisms. If the plan is correct and approved, apply it explicitly:

   ```sh
   terraform -chdir=infrastructure/aws apply
   ```

2. Build and upload the dashboard. Replace the region if changed.

   ```sh
   export AWS_REGION=us-east-2
   npm run build --workspace=@earth-on-trial/dashboard
   aws s3 sync apps/dashboard/dist/ "s3://$(terraform -chdir=infrastructure/aws output -raw dashboard_bucket)/"
   aws cloudfront create-invalidation --distribution-id "$(terraform -chdir=infrastructure/aws output -raw distribution_id)" --paths '/*'
   ```

   Check `/health` and `/api/report` on the `public_url` output. Configure the Twilio phone number and browser TwiML App webhooks using that HTTPS URL. Set the Conversation Relay WebSocket URL to the separate `websocket_url` output; the relay does not use the CloudFront URL.

3. Keep runtime secrets in Parameter Store. Create applicable single-line `SecureString` parameters under the prefix shown by `terraform -chdir=infrastructure/aws output -raw secret_parameter_prefix`: `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID`, and `BROWSER_ACCESS_KEY`. Use the AWS-managed SSM KMS key, enter values through the AWS console, and restrict read access. Never put secrets in Git.

The GitHub Actions workflow tests and packages the API, updates the Lambda functions, deploys the dashboard, checks `/health`, and invalidates CloudFront. It does **not** apply Terraform. Configure the `main` GitHub environment to allow only the `main` branch, then set `AWS_REGION`, `AWS_ROLE_ARN`, `HTTP_LAMBDA_NAME`, `WEBSOCKET_LAMBDA_NAME`, `RELAY_WORKER_LAMBDA_NAME`, `END_CALL_LAMBDA_NAME`, `DASHBOARD_BUCKET`, `DISTRIBUTION_ID`, and `PUBLIC_URL` from Terraform outputs. The OIDC deployment role is optional.

To enable that role, use an existing GitHub Actions OIDC provider or create one for `https://token.actions.githubusercontent.com` with audience `sts.amazonaws.com`. Set Terraform's `github_oidc_provider_arn` to its ARN and keep that value configured on future Terraform runs. The trust policy is restricted to this repository's configured `main` environment subject; protect that environment and its branch policy. The role updates the four Lambda packages, uploads dashboard files, and invalidates CloudFront. Do not configure long-lived AWS keys or Twilio secrets as GitHub variables.

Before teardown, back up data you need. Terraform does not empty a non-empty S3 dashboard bucket automatically. Destroying the DynamoDB tables permanently deletes report data; separately created secret parameters under `/secrets/` also need deliberate cleanup. Review remaining AWS and Twilio resources and charges after teardown.

### MVP boundary and acceptance criteria

The initial implementation is limited to one VEX-9 persona, a Twilio voice experience, three curated experiments, validated evidence, deterministic fictional belief updates, a shared report, and a read-only React dashboard. User accounts, multiple personas, multiplayer, 3D, extensive analytics, raw audio storage, and unrestricted agent tools are out of scope.

The MVP is accepted when a judge can complete a short phone or browser voice exchange; a meaningful completed turn produces validated evidence and a bounded report update; the shared report persists and is reflected by the dashboard; and setup, tests, privacy, and cost controls are documented.

### Spending, privacy, and retention

Local setup and tests must not make paid service calls or provision cloud resources. Obtain explicit approval before any potentially billable Twilio, model, hosting, or AWS use. Never commit credentials. The application must not retain raw audio, full transcripts, caller phone numbers, or credentials; persisted report, call-summary, and evidence data must expire after 30 days.

### Public privacy and deletion

The voice experience is a fictional trial. It must not be used to collect private information. The API stores hashed call IDs, short evidence summaries, report scores, and timestamps. For AWS calls, up to eight recent dialogue messages (at most 1,200 characters each) are temporarily stored in DynamoDB for conversation continuity; relay frames are queued for asynchronous processing. Session data is explicitly deleted on disconnect or at the call deadline; its TTL is set to the deadline plus five minutes as a fallback, but DynamoDB may physically delete it later. A raw Twilio CallSid is kept in transient call-control state only until terminal confirmation. Raw audio and full transcripts are not retained in report records. Report data expires after 30 days.

Publish the repository/project contact address before public deployment. For a deletion request, provide only an identifier or timing needed for an operator to locate the hashed call record; do not send transcripts or secrets. The operator deletes matching call and evidence records or tears down the data tables for a complete deployment purge. Twilio, Bedrock, AWS, backup, and infrastructure logs may have separate retention periods and require provider-side deletion.

See the [judge guide](docs/judge-guide.md) for the current readiness assessment and public-access materials. It distinguishes owner-confirmed live behavior from checks not independently verified or documented here.