# API and integration reference

Local development runs the Fastify API on port 3000 by default. In AWS, API Gateway HTTP API invokes the Lambda HTTP handler for REST and Twilio webhooks, while a separate API Gateway WebSocket API handles Conversation Relay. Public report endpoints have no application authentication. They expose sanitized summaries, not caller identifiers or phone numbers.

## HTTP endpoints

| Method and path | Purpose | Important responses |
| --- | --- | --- |
| `GET /health` | Process liveness | `200` with `{"status":"ok"}`. This does **not** check DynamoDB, Bedrock, Twilio, or the WebSocket path. |
| `GET /api/report` | Report plus up to 20 newest evidence items | `200` with `storageMode`, `report`, and `evidence`; `503` if repository access fails. |
| `GET /api/report/evidence?limit=20&offset=0` | Newest-first evidence page with `total`, `limit`, `offset`, `hasMore` | `limit` is an integer from 1 to 50, default 20; `offset` is a non-negative integer, default 0; `400` for invalid limits and `503` for repository failure. |
| `GET /api/calls/:callId` | Sanitized call summary | Accepts a Twilio call SID or 64-character SHA-256 call identifier. Returns only status, experiment, timing, and a sanitized summary; `400` for invalid identifiers, `404` for missing/expired calls, and `503` for repository failure. |
| `POST /api/browser/call-token` | Issue a Twilio Voice SDK token | Requires `x-browser-access-key`; returns `{"token":"..."}` and `Cache-Control: no-store`. Missing configuration yields `503`, wrong key `403`, and rate limiting `429` with `Retry-After`. |
| `POST /voice/inbound` | Twilio phone-call webhook | Validates signature and form body, then returns Conversation Relay or hangup TwiML. |
| `POST /voice/browser` | TwiML App browser-call webhook | Validates signature, issued identity, and admission; returns Conversation Relay or hangup TwiML. |
| `POST /voice/status` | Twilio call status callback | Validates signature, reconciles terminal status, and returns hangup TwiML. |
| `GET /voice/relay` | Local Conversation Relay WebSocket upgrade | Validates the Twilio signature against the configured public WebSocket URL; unauthorized sockets close with code `1008`. In AWS, Twilio connects to the `websocket_url` output; API Gateway invokes the WebSocket Lambda and SQS FIFO worker. |

Twilio HTTP routes expect `application/x-www-form-urlencoded`, `x-twilio-signature`, `TWILIO_AUTH_TOKEN`, and the exact `PUBLIC_BASE_URL`; missing configuration returns `503`, invalid signatures `403`, and unsupported content type `415`. The AWS relay URL is separate from the HTTPS webhook base. Configure webhook URLs and provider credentials as described in the [README](../README.md#phase-2-conversation-relay-voice-spike). Do not use the WebSocket as a general public API.

The token limit is 10 requests per minute **per API process**, shared by all clients and including rejected attempts. It is not a distributed or per-user limit. Each browser token is valid for 300 seconds and is scoped to the configured TwiML App. It does not accept an arbitrary destination.

## Report response

Example empty in-memory report:

```json
{
  "storageMode": "memory",
  "report": {
    "humanityConfidence": 10,
    "evaluatorConfidence": 91,
    "verdict": "UNDER_REVIEW",
    "totalCalls": 0,
    "totalEvidence": 0,
    "reportVersion": 1,
    "updatedAt": null,
    "latestExperimentId": null,
    "latestEvidence": null,
    "latestNote": null
  },
  "evidence": []
}
```

`storageMode` is `memory` or `dynamodb`. The nullable latest fields may be populated after calls or evidence. Each evidence view contains `experimentId`, `category`, `callerArgument`, `supportingReason`, `alienCounterargument`, `anomalyDetected`, `anomalyExplanation`, `humanityDelta`, `evaluatorDelta`, and `createdAt`. See the TypeScript definitions in [reportRepository.ts](../apps/api/src/reportRepository.ts). The separate evidence endpoint returns `{"storageMode":"...","evidence":[...]}`.

These are fictional narrative values. There is no public reset endpoint. Summary sanitization is best-effort, so public exposure still requires the privacy review in [security and privacy](security-privacy.md).

## Local checks

With the API running locally:

```sh
curl -fsS http://localhost:3000/health
curl -fsS http://localhost:3000/api/report
curl -fsS 'http://localhost:3000/api/report/evidence?limit=20'
```

These reads do not initiate a call. If DynamoDB is configured, report reads access AWS and may incur charges.
