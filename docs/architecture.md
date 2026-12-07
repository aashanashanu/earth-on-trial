# Architecture

EARTH: ON TRIAL is a voice-first fictional trial. Callers defend humanity to VEX-9; an independently evaluated subset of their answers updates a shared, fictional report. The initial scope and acceptance criteria are in the [requirements](../Project_Requirement_Doccument.md) and [README](../README.md).

## System context

```mermaid
flowchart LR
    caller[Phone caller] --> twilio[Twilio Voice and Conversation Relay]
    browser[Browser dashboard] --> cf[CloudFront]
    browser -->|Twilio Voice SDK| twilio
    cf -->|static content| s3[Private S3 dashboard]
    cf -->|API and WebSocket| api[Fastify API]
    twilio -->|signed webhooks and WebSocket| cf
    api -->|dialogue and evaluation| bedrock[Amazon Bedrock: Nova 2 Lite]
    api -->|report and evidence| db[(DynamoDB)]
```

This depicts the configured AWS deployment, not a confirmed live deployment. Locally, Vite serves the dashboard and proxies `/api` and `/voice` to the API. Without DynamoDB table names, a non-production API uses an in-memory repository. See [infrastructure](infrastructure.md) for network boundaries and [development](development.md) for local setup.

## Main paths

### Voice and dialogue

1. A phone call reaches Twilio, which POSTs to `/voice/inbound`. For browser calling, the dashboard requests a short-lived access token at `/api/browser/call-token`, then the Twilio Voice SDK initiates a call via the configured TwiML App and `/voice/browser`.
2. The API validates the Twilio signature and checks admission with the process-local call guard. Accepted calls receive Conversation Relay TwiML pointing to `/voice/relay`; rejected calls receive hangup TwiML.
3. Twilio opens the signed WebSocket. The API deterministically selects one experiment from the call ID, maintains bounded dialogue history in memory, and streams Bedrock dialogue text back to Conversation Relay.
4. Interruption and disconnect abort an active stream. Status callbacks and the guard manage call termination on a best-effort basis.

The three experiments are E001, The Connected Species (empathy); E002, The Selfless Species (cooperation); and E003, The Inconsistent Species (long-term reasoning). Dialogue does not directly change the report. Relevant implementation: [app.ts](../apps/api/src/app.ts), [twilio.ts](../apps/api/src/twilio.ts), [voiceRelay.ts](../apps/api/src/voiceRelay.ts), and [callGuard.ts](../apps/api/src/callGuard.ts).

### Evidence and report

1. A completed caller turn must have at least 15 characters and three words and must not match the implemented prompt-injection patterns before evaluation.
2. The separate Bedrock evaluator returns JSON. Application code validates the exact fields, category, numeric ranges, and anomaly consistency, allowing at most one repair attempt. Invalid results do not update the report.
3. The processor derives an evidence ID from a hashed call ID and turn index. The repository checks duplicates, sanitizes summary text, applies deterministic scoring, and saves evidence and call summaries.
4. DynamoDB writes the evidence, report version, and call summary in a conditional transaction; conflicts are recalculated and retried. Reads filter expired records and rebuild the report from retained evidence. The dashboard polls `/api/report` every 30 seconds and allows manual refresh.

Sources: [evidence.ts](../apps/api/src/evidence.ts), [evidenceService.ts](../apps/api/src/evidenceService.ts), [beliefEngine.ts](../apps/api/src/beliefEngine.ts), and [reportRepository.ts](../apps/api/src/reportRepository.ts).

## Fictional scoring

Initial humanity confidence is 42, evaluator confidence is 91, and the verdict is `UNDER_REVIEW`. Humanity changes by symmetric rounding of `3 * argumentQuality`; evaluator confidence changes by symmetric rounding of `-3 * confidenceInAssessment` only for an anomaly. Each actual change is at most three points, and scores are bounded to 0–100.

Humanity confidence of at least 70 yields `HUMANITY_PRESERVED`; confidence of at most 20 combined with evaluator confidence of at least 80 yields `EXTINCTION_RECOMMENDED`; otherwise the verdict is `UNDER_REVIEW`. These are narrative indicators, not factual assessments of humanity.

## Reliability and current boundaries

- Call grants, active calls, dialogue history, rate limits, and guard state are per process. Restarts and multiple instances can break admission and spend controls. There is no crash recovery for active calls.
- Dialogue is bounded to eight history messages, 1,200 characters per message and spoken response, a 15-second timeout, and one bounded retry. Evidence evaluation has a 20-second timeout.
- DynamoDB report reads scan the calls and evidence tables, which is suitable only for small MVP datasets and can grow in cost and latency.
- Local application tests use mocks. Live Twilio calls, Bedrock behavior and cost, DynamoDB TTL/concurrency, and the full deployed path remain unverified until approved tests are performed.
- Authentication, retention limitations, and public-exposure risks are detailed in [security and privacy](security-privacy.md).
