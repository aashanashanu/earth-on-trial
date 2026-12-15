# Development and testing

## Repository map

| Path | Responsibility |
| --- | --- |
| [apps/api/src](../apps/api/src) | Fastify routes, Twilio, Bedrock clients, conversation, evidence, scoring, and repositories. |
| [apps/api/test](../apps/api/test) | Offline Node test-runner tests and mocked integrations. |
| [apps/dashboard](../apps/dashboard) | React/Vite dashboard and browser-call control. |
| [infrastructure/aws](../infrastructure/aws) | Terraform root, serverless modules, and mock-provider tests; see [infrastructure](infrastructure.md). |
| [Dockerfile](../Dockerfile) | Production API image; compiles TypeScript and installs production dependencies. |
| [.github/workflows/deploy.yml](../.github/workflows/deploy.yml) | Main-branch and manual GitHub Actions deployment. |
| [Product requirements](product-requirements.md) | Product scope, privacy, and acceptance conditions. |
| [Judge guide](judge-guide.md) | Readiness status and evaluation walkthrough. |

## Start locally

Requirements: Node.js 22+ and npm. From the repository root:

```sh
npm ci
cp .env.example .env
npm run dev:api
```

In another terminal:

```sh
npm run dev:dashboard
```

The API is at `http://localhost:3000`. Vite prints its own dashboard URL and proxies `/api` and `/voice` to the API. With all DynamoDB table names unset and `NODE_ENV` not `production`, the report uses temporary in-memory state. Do not commit `.env` or paste credentials into issues or logs.

The local dashboard/report can be inspected without external credentials. Live voice additionally needs a public HTTPS/WSS URL and Twilio configuration; dialogue and evidence need Bedrock access. Configure these only after approving potentially billable usage. See [security and privacy](security-privacy.md).

## Checks

```sh
npm test
npm run typecheck
npm run build --workspace=@earth-on-trial/dashboard
terraform -chdir=infrastructure/aws fmt -check -recursive
terraform -chdir=infrastructure/aws init -backend=false
terraform -chdir=infrastructure/aws validate
terraform -chdir=infrastructure/aws test
```

The application tests use Node's test runner with mocked providers; they do not make AWS or Twilio calls. Terraform tests use a mock AWS provider; `terraform test` requires Terraform 1.7 or newer. Terraform initialization downloads the provider but does not apply or provision the stack. The dashboard build writes ignored output under `apps/dashboard/dist`.

To run a focused API test, for example:

```sh
node --import tsx --test apps/api/test/reportApi.test.ts
```

Tests and successful local builds do not prove live provider compatibility, pricing, DynamoDB concurrency, or end-to-end voice. The AWS deployment workflow also builds the Docker image, which requires a running Docker daemon for local verification.

## Configuration overview

The canonical local variable list is [.env.example](../.env.example). `PUBLIC_BASE_URL` must match the externally visible HTTPS origin for Twilio signature checks. `AWS_REGION` and `BEDROCK_MODEL_ID` select the model region and profile. Set all three DynamoDB table names together, or none for local memory mode; production requires all three. Voice credentials, browser access key, and call limits are described in the [README](../README.md#phase-2-conversation-relay-voice-spike).

## Change checklist

- Keep voice dialogue separate from validated evidence and deterministic scoring.
- Add focused tests for changed behavior; preserve signature checks, bounded execution, idempotency, and expiry.
- Update the relevant API, architecture, infrastructure, operations, or privacy document when behavior changes.
- Before pushing to `main`, remember that the configured GitHub workflow automatically deploys and restarts the API when AWS deployment variables are set.
