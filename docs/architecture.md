# Architecture

EARTH: ON TRIAL is a voice-first fictional trial. Callers defend humanity to VEX-9; an independently evaluated subset of their answers updates a shared, fictional report. The initial scope and acceptance criteria are in the [product requirements](product-requirements.md) and [README](../README.md).

## System context

```mermaid
flowchart LR
    caller[Phone caller] --> twilio[Twilio Voice and Conversation Relay]
    browser[Browser dashboard] --> cf[CloudFront]
    browser -->|Twilio Voice SDK| twilio
    cf -->|static content| s3[Private S3 dashboard]
    cf -->|HTTP API and signed webhooks| http[API Gateway HTTP API]
    http --> api[HTTP Lambda]
    twilio -->|signed WebSocket| ws[API Gateway WebSocket API]
    ws --> router[WebSocket Lambda]
    router --> queue[SQS FIFO]
    queue --> worker[Relay worker Lambda]
    worker -->|response frames| ws
    api -->|report and call state| db[(DynamoDB)]
    worker -->|session and evidence state| db
    worker -->|dialogue and evaluation| bedrock[Amazon Bedrock: Nova 2 Lite]
```

This depicts the intended AWS deployment, not a confirmed live deployment. Locally, Vite serves the dashboard and proxies `/api` and `/voice` to the Fastify API, which continues to own the local WebSocket. The deployed Twilio WebSocket connects directly to the API Gateway WebSocket endpoint; API Gateway invokes a lightweight Lambda that queues incoming frames, and an SQS FIFO worker processes them and posts replies back to the connection. See [infrastructure](infrastructure.md) for deployment resources and [development](development.md) for local setup.

## Main paths

### Voice and dialogue

1. A phone call reaches Twilio, which POSTs to `/voice/inbound`. For browser calling, the dashboard requests a short-lived access token at `/api/browser/call-token`, then the Twilio Voice SDK initiates a call via the configured TwiML App and `/voice/browser`.
2. The HTTP Lambda validates the Twilio signature and checks call admission using persisted state. Accepted calls receive Conversation Relay TwiML pointing to the API Gateway WebSocket URL; rejected calls receive hangup TwiML.
3. Twilio opens the signed WebSocket. API Gateway invokes the WebSocket Lambda for each event; relay messages are queued FIFO and processed asynchronously by the worker. The worker deterministically selects an experiment, loads bounded conversation state, streams Bedrock dialogue text through the API Gateway Management API, and saves updated state.
4. Interruption and disconnect events are handled across Lambda invocations. Twilio status callbacks update call records; disconnect deletes the conversation context but does not release the call slot until terminal call status is confirmed. A Step Functions Standard workflow waits to the absolute deadline and invokes the end-call Lambda. Its input contains only the hashed call key.

The three experiments are E001, The Connected Species (empathy); E002, The Selfless Species (cooperation); and E003, The Inconsistent Species (long-term reasoning). Each has several opening questions; the experiment and opening are selected deterministically per call so the same question is used when a serverless session resumes. Dialogue does not directly change the report. Relevant implementation: [app.ts](../apps/api/src/app.ts), [twilio.ts](../apps/api/src/twilio.ts), [voiceRelay.ts](../apps/api/src/voiceRelay.ts), and [callGuard.ts](../apps/api/src/callGuard.ts).

### Evidence and report

1. A completed caller turn must have at least 15 characters and three words and must not match the implemented prompt-injection patterns before evaluation.
2. The separate Bedrock evaluator returns JSON. Application code validates the exact fields, category, numeric ranges, and anomaly consistency, allowing at most one repair attempt. Invalid results do not update the report.
3. The processor derives an evidence ID from a hashed call ID and turn index. The repository checks duplicates, sanitizes summary text, applies deterministic scoring, and saves evidence and call summaries.
4. DynamoDB writes the evidence, report version, and call summary in a conditional transaction; conflicts are recalculated and retried. Reads filter expired records and rebuild the report from retained evidence. The dashboard polls `/api/report` every 30 seconds and allows manual refresh.

Sources: [evidence.ts](../apps/api/src/evidence.ts), [evidenceService.ts](../apps/api/src/evidenceService.ts), [beliefEngine.ts](../apps/api/src/beliefEngine.ts), and [reportRepository.ts](../apps/api/src/reportRepository.ts).

## Fictional scoring

Initial humanity confidence is 30, evaluator confidence is 91, and the verdict is `UNDER_REVIEW`. Despite its historical name, `argumentQuality` measures the direction and strength of evidence for the relevant human trait, not how persuasive or articulate the caller is. Evidence for and against the trait is assessed using the same standard; ambiguous or irrelevant evidence is neutral. Each experiment supplies the evaluator with a tentative skeptical assumption, and an anomaly requires a specific, relevant challenge to that assumption. Humanity changes by symmetric rounding of `3 * argumentQuality`; evaluator confidence changes by symmetric rounding of `-3 * confidenceInAssessment` only for an anomaly. Each actual change is at most three points, and scores are bounded to 0–100. The model's assessment is probabilistic and can still be mistaken.

Humanity confidence of at least 70 yields `HUMANITY_PRESERVED`; confidence of at most 20 combined with evaluator confidence of at least 80 yields `EXTINCTION_RECOMMENDED`; otherwise the verdict is `UNDER_REVIEW`. These are narrative indicators, not factual assessments of humanity.

## Reliability and current boundaries

- AWS Lambda instances are ephemeral. Call grants, active-call reservations, relay context, ordering, and call limits must be persisted; do not rely on warm-instance memory for safeguards.
- Dialogue is bounded to eight history messages, 1,200 characters per message and spoken response, a 30-second timeout, and one bounded retry. Evidence evaluation has a 20-second timeout. Local silence prompts use process timers; they do not persist across serverless Lambda invocations.
- DynamoDB report reads scan the calls and evidence tables, which is suitable only for small MVP datasets and can grow in cost and latency.
- Local application tests use mocks. The project owner confirms live provider behavior and public call access work; this documentation does not independently retest those paths. Bedrock cost, DynamoDB TTL/concurrency, API Gateway WebSocket callbacks, SQS retries/order, and deployed recovery are not verified here.
- Authentication, retention limitations, and public-exposure risks are detailed in [security and privacy](security-privacy.md).
