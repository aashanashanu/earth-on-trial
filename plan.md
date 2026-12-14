# EARTH: ON TRIAL — Phased Completion Plan

## Goal and approach

Deliver a hackathon-ready MVP within the user's stated two-week constraint. The repository has an API and dashboard foundation, an unverified voice spike, and an offline-tested dialogue integration. Prioritize a verified live voice experience before building the dashboard. Build one complete path; do not implement two competing voice stacks.

The implementation will follow the requirement document's Node.js/TypeScript, Fastify, React/Vite, and DynamoDB direction, with Twilio Conversation Relay for voice. Keep dialogue, evidence evaluation, belief updates, and persistence decoupled from Twilio. The user will add account credentials locally when ready; never put credentials in the repository or ask them to share secrets in chat.

## Confirmed decisions and constraints

- Target: hackathon MVP, not a production-scale product.
- Use Twilio Conversation Relay as the permanent voice-stack selection; do not build a competing Agent Connect prototype.
- Support both inbound phone calls and browser calling for judge access.
- Use Amazon Nova 2 Lite on Amazon Bedrock for dialogue and evidence evaluation; validate its quality, latency, and cost with text fixtures before relying on it.
- Use DynamoDB for shared persistence; use local-only infrastructure for development where practical.
- Give the dashboard a distinct, original visual direction rather than following the supplied image.
- Expire all persisted report, call-summary, and evidence data after 30 days. Do not retain raw audio or full transcripts.
- Prefer free tiers and require explicit user approval before any paid spend, including Twilio, model, hosting, or AWS charges.
- The user has a Twilio account and will add credentials later for testing.

## Verified requirement and reference findings

- The current Devpost overview and rules require a real-time interactive voice agent; Track 2 is for a distinctive fictional character. Entries need a public open-source repository, a public YouTube video under three minutes, and judge access through a phone number or hosted call trigger. The criteria emphasize working Twilio integration, natural interaction, implementation, originality, and presentation.
- Devpost resources list Conversation Relay as a fast path for a text LLM and Agent Connect as recommended for agents built independently or across channels. Conversation Relay is selected; its voice quality, turn handling, latency, and costs still need live validation.
- Current U.S. Twilio pricing lists Conversation Relay at $0.07/minute, in addition to voice and number charges; recheck current rates and account credits before any live testing.
- Twilio Conversation Relay documentation requires signature validation for HTTP webhooks and the WebSocket handshake. WebSocket handling must follow the documented setup, prompt, interruption, error, and response message contracts, including correct completion signaling for streamed text.
- The Twilio Voice JavaScript SDK tutorial provides a browser-call path, but it requires a server-minted access token and TwiML app configuration. Browser access must not permit arbitrary destinations or anonymous paid actions.
- Twilio security references recommend layered controls: authentication for any call-triggering endpoint, call-duration and concurrency limits, restricted destinations, cost/usage thresholds, credential isolation, and minimal/redacted logs. Twilio signature validation alone does not protect an application endpoint that can initiate a billable action.
- The official resource page and rules are authoritative for requirements and credits. Recheck them at submission time because event details, credits, and pricing can change.
- The [Nova 2 Lite model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html) lists response streaming and tool calling, but not Bedrock's enforced structured outputs. Evaluator results must be validated in application code.

References reviewed:

- [Hackathon overview](https://twilio.devpost.com/)
- [Hackathon resources](https://twilio.devpost.com/resources)
- [Official rules](https://twilio.devpost.com/rules)
- [Conversation Relay documentation](https://www.twilio.com/docs/voice/conversationrelay)
- [Conversation Relay onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding)
- [Conversation Relay WebSocket messages](https://www.twilio.com/docs/voice/conversationrelay/websocket-messages)
- [Twilio Voice pricing](https://www.twilio.com/en-us/voice/pricing)
- [Voice JavaScript SDK and Conversation Relay tutorial](https://www.twilio.com/en-us/blog/developers/tutorials/product/voice-ai-conversationrelay-twilio-voice-sdk)
- [Twilio Usage Triggers](https://www.twilio.com/docs/usage/api/usage-trigger)
- [Twilio Anti-Fraud Developer's Guide](https://www.twilio.com/docs/usage/anti-fraud-developer-guide)
- [Securing voice-agent demos](https://www.twilio.com/en-us/blog/developers/best-practices/secure-voice-agent-demos)
- [Nova 2 Lite model card and inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-nova-2-lite.html)
- [Amazon Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Requirement coverage gaps and additions

The plan covers the core vertical slice, but the following requirement details need explicit implementation and acceptance gates:

| Gap to close | Required plan addition |
| --- | --- |
| Sanitized call-summary API | Implement and test `GET /api/calls/:callId`; ensure it exposes only status, experiment, timing, and an anonymized summary, with no phone number or transcript. | Code complete; live verification remains pending |
| Complete text-fixture coverage | Test T001-T010, including weak claims, mixed/negative evidence, emotional appeals, unsupported universals, prompt injection, off-topic requests, empty transcripts, and duplicate evidence commits. | Offline coverage added |
| Public privacy notice and deletion process | Publish a privacy notice and document 30-day retention/deletion behavior. Do not retain raw audio or full transcripts. | Documentation complete |
| Abuse controls | Implement malformed-request rejection, repeated-call rate limiting, cooldown or queue behavior at capacity, usage/cost alerts, and clean limit termination. | Per-source admission limit and malformed-body rejection added; provider-side live controls remain pending |
| Admin-only report reset | If reset is exposed, require an authenticated admin mechanism and audit/confirmation behavior. The judge dashboard itself must remain read-only and expose no reset control. | No reset endpoint exists; not applicable |
| Submission completeness | Package the README, license, demo script, public video, repository visibility, judge access, and submission checklist. Recheck current Devpost rules and limits immediately before submission. | Submission checklist and demo rehearsal guide added; actual video/link pending |
| Live verification | Do not mark voice, Bedrock, DynamoDB, deployment, or judge-access gates complete until approved live tests produce observed evidence. |

## Phases and completion gates

### Phase 1 — Establish the MVP and spending guardrails

- Convert the requirement document into acceptance criteria and an implementation boundary; exclude deferred items such as multiple personas, user accounts, multiplayer, 3D, and extensive analytics.
- Confirm current Twilio account eligibility, number/credit status, the two access paths, and provider/service pricing.
- Create the TypeScript API and React dashboard project foundations, `.env.example`, local run instructions, test commands, and secret-safe ignore rules.
- Use local development services wherever possible. Do not provision a paid resource or make a paid model call without user approval.

**Gate:** A reproducible local project skeleton, documented environment setup, and an agreed no-spend test plan.

### Phase 2 — Prove the Conversation Relay call

- Build the smallest viable Conversation Relay spike using current official documentation and starter material.
- Use a scripted or mocked text response to isolate voice-path testing from model costs; add Nova in Phase 3.
- Measure Conversation Relay's voice quality, interruption/turn handling, browser support, latency, and itemized cost during approved live tests.
- Prove a minimal live interaction through an inbound Twilio number and a browser call, including Twilio signature checks and a clean call end.
- Protect browser token/call initiation; do not add arbitrary outbound-number functionality.

**Gate:** One selected Twilio path supports a successful phone and browser conversation, or a blocker is surfaced for a user decision before expanding.

**Phase 2 implementation status:** The user has permanently selected Conversation Relay. It supports a direct TypeScript/WebSocket integration with Twilio STT and TTS, and can serve both phone and browser calls. Agent Connect was considered from documentation but was not prototyped; no further comparison is required.

The repository now contains scripted Conversation Relay TwiML and WebSocket handling, Twilio webhook and handshake signature checks, browser access-token minting, fixed browser-call routing, and a browser calling control. No live call has been attempted because the required Twilio credentials and public WSS endpoint are not configured. This is an explicit Phase 2 blocker, not a claimed gate pass.

### Phase 3 — Implement VEX-9 and reliable conversation state

- Implement the persona, concise spoken responses, one-question-at-a-time behavior, three curated experiments, and deterministic experiment selection.
- Add a Bedrock Runtime client using the AWS SDK for TypeScript, with `AWS_REGION` and `BEDROCK_MODEL_ID` from the environment and credentials from the SDK's default credential chain. Use a supported Nova 2 Lite inference profile; verify its region, cross-region routing, account access, permissions, and current rates before live use.
- Integrate Nova 2 Lite through a dialogue interface independent of Twilio. Stream text with Bedrock's ConverseStream API into the selected voice protocol; Twilio remains responsible for speech recognition and synthesis.
- Limit context and output tokens; enforce timeouts and bounded retries. Cancel the active model stream on interruption or disconnect so stale text is not spoken, and surface model failures without leaking sensitive details.
- Handle setup, completed caller turns, interruptions, silence/timeouts, disconnects, and model errors using the selected voice protocol.
- Keep conversational dialogue separate from evidence scoring; VEX-9 must not directly mutate report scores.
- Test locally with mocked Bedrock responses and text-only fixtures, including streaming, interruption, timeout, and error cases; no AWS credentials or network calls are required for these tests.
- After explicit approval for potentially billable calls, run a small live fixture set and short voice tests. Record response quality, time to first text and complete response, token usage, and estimated Bedrock cost separately from Twilio charges; compare the results with the voice experience's needs.

**Gate:** Offline tests pass, and approved live tests demonstrate the persona, relevant cross-examination, graceful failures, usable turn-taking, and acceptable observed latency and cost. If live testing is not approved or the model is inadequate, record the blocker rather than claiming the gate passed.

**Phase 3 implementation status:** The API now selects one of three experiments deterministically per call, maintains bounded in-memory dialogue context, and streams Nova 2 Lite `ConverseStream` output to Conversation Relay. It has explicit timeout/retry bounds, interruption and disconnect cancellation, silence handling, and safe model-error responses. Mocked offline tests cover these behaviors and do not call AWS. The live Bedrock quality, latency, and cost gate remains unverified.

### Phase 4 — Build evidence validation and deterministic belief updates

- Define typed evaluator output and allowed experiment/category values; validate all fields and numeric bounds.
- Use Nova 2 Lite for a separate evaluator request, asking for the defined evidence schema via prompting or tool calling. Bedrock does not enforce structured outputs for this model; parse and validate the returned payload in application code and never trust schema adherence or score changes to the model.
- Evaluate only completed, meaningful caller turns; permit at most one constrained repair attempt and commit no update if output remains invalid.
- Implement bounded, deterministic updates for both confidence indicators, verdict behavior, rounding, idempotency, and an audit record.
- Add focused tests for positive/neutral/negative evidence, invalid outputs, score boundaries, anomalies, duplicate events, and the supplied text fixtures.
- Add explicit T001-T010 fixture cases and assertions for prompt-injection refusal, off-topic redirection, empty/unintelligible transcript handling, and exactly-once duplicate commits.

**Gate:** Invalid or duplicate evaluator output cannot produce an incorrect or repeated score update; all update behavior is covered by tests.

**Phase 4 implementation status:** Typed evaluator output is strictly parsed, experiment/category matched, bounded, and eligible for one constrained repair attempt. Meaningful completed turns are evaluated separately from dialogue; invalid, duplicate, empty, and recognized prompt-injection turns do not apply another update. The deterministic belief engine clamps per-item changes and score bounds, derives verdict bands, and records score before/after values in an audit record. Offline tests cover validation, repair, score direction, anomaly effects, boundaries, and duplicate handling.

### Phase 5 — Persist the shared report with 30-day expiration

- Implement repository interfaces and DynamoDB-backed report, call-summary, and evidence persistence; develop and test locally before cloud provisioning.
- Use conditional writes/transactions and idempotency to protect concurrent updates.
- Apply the 30-day expiration policy to all persisted records. Filter expired records in application reads even while database TTL cleanup is pending; rebuild report state from retained evidence and return to the documented initial fictional indicators when no evidence remains.
- Store only sanitized, anonymized summaries and evidence; never store raw audio, full transcripts, caller phone numbers, or credentials.
- Add tests for expiration behavior, report reconstruction, concurrency, retries, and persistence failures.
- Implement `GET /api/calls/:callId` with a strict redaction allowlist and test that phone numbers, transcripts, credentials, and other caller identity fields cannot be returned.
- Document the privacy notice, 30-day retention behavior, and deletion process in the README and operations documentation.

**Gate:** State survives separate calls, concurrent commits do not overwrite each other, and expired data no longer appears in API results or the derived report.

**Phase 5 implementation status:** A repository interface now has an in-memory local/test implementation and a DynamoDB implementation. The DynamoDB path uses conditional transactions, report-version conflict retries, stable hashed call/evidence IDs, 30-day TTL fields, application-side expiration filtering, and reconstruction from retained evidence. No AWS tables were provisioned or accessed; the durable-storage, concurrency, and TTL gates remain unverified until explicitly approved live validation.

### Phase 6 — Build the read-only Humanity Report dashboard

- Establish an original visual direction and get approval on a lightweight wireframe before implementation; do not reuse third-party branding/assets from the reference image.
- Display verdict, both indicators, call/evidence totals, latest experiment, latest evidence, and a timeline with counterarguments, anomalies, deltas, and timestamps.
- Read only sanitized backend data, refresh after committed updates, and show loading, stale, empty, and unavailable states clearly.
- Make the dashboard usable on a judge's typical browser/device without exposing caller identities or administrative reset controls.

**Gate:** The dashboard accurately reflects persisted API state and clearly distinguishes missing/stale data from a successful empty report.

**Phase 6 implementation status:** The user approved an original alien trial-console wireframe. The responsive dashboard now reads the report/evidence APIs, displays verdict, both indicators, counts, latest experiment/evidence/internal note, and the counterargument/anomaly timeline, and preserves browser calling. It polls for updates and distinguishes loading, empty, unavailable, stale, and temporary in-memory data. The UI build and type checks pass; it has not yet been validated against live DynamoDB data.

### Phase 7 — Harden, deploy, and validate both access paths

- Verify Twilio signatures on webhooks and WebSocket handshakes; protect browser token/call initiation separately with authorization, rate limits, destination restrictions, and server-side limits.
- Configure call duration, concurrency, usage alerts/circuit breakers, model timeouts and token limits, redacted logs, least-privilege credentials, and safe failure behavior. Confirm the exact thresholds with the user before public exposure.
- Review Bedrock invocation logging and data-handling settings before live use; do not enable retention of prompts or full conversation content in application or model invocation logs.
- Deploy only to services within the approved/free budget; request explicit approval before any paid resource or model usage. Configure HTTPS/WSS, health checks, and Twilio webhooks only after a cost check.
- Run integration and end-to-end acceptance checks: phone and browser calls, interruptions, persistence, expired-data behavior, concurrent calls, dashboard updates, and graceful termination.
- Reject malformed webhooks and duplicate retry events; add repeated-call rate limiting and a cooldown or queue when the configured concurrency limit is reached.
- Configure usage triggers and monitored spend thresholds, test circuit-breaker and limit behavior, and verify that calls terminate cleanly with no arbitrary outbound destination.
- If report reset exists, gate it behind an authenticated admin mechanism; the public dashboard and APIs must remain read-only to callers and judges.

**Gate:** A clean judge device can use the phone number and browser path; security, retention, cost controls, and recovery behavior pass the documented checks.

### Phase 8 — Package the hackathon submission

- Update README with architecture, local setup, environment variables, tests, Twilio/model/database setup, security, privacy/retention, costs, limitations, and judge access.
- Confirm the existing license is visible and compatible; ensure the public repository contains no credentials, sensitive logs, or personal data.
- Prepare an original demo script and public YouTube video under three minutes, showing the live call in the first 10–15 seconds and the actual evidence/report update.
- Verify the submission text, working access details, repository visibility, and current official requirements.
- Include a short privacy notice, data-retention/deletion summary, known limitations, and direct clean setup/judge access instructions in the README.
- Rehearse the 2:45 demo script and record a live call plus the actual dashboard update; do not hard-code fictional post-call values into the demo or dashboard.

**Gate:** A fresh setup follows the README, judges can reach the project, the demo reflects real behavior, and the submission checklist is complete.

## Execution notes and open checkpoints

- The first implementation milestone is voice-first; dashboard work follows a proven call/evidence path.
- Conversation Relay is the permanent voice-stack selection. Nova 2 Lite is selected for dialogue and evaluation but must be validated with fixtures before use.
- For the initial single-process demo, the user confirmed a 240-second call duration and three concurrent calls across both access paths. The in-memory safeguards are best-effort and do not provide a hard cost ceiling or crash/restart recovery.
- No paid Twilio, model, hosting, or AWS use is authorized by this plan. Ask for approval before any charge, including a deployment that exceeds free-tier limits.
- Confirm the selected dashboard wireframe and concrete call/concurrency/cost thresholds with the user before those choices are implemented or made public.
- Keep the initial confidence values fictional and labeled as narrative indicators, not factual measurements of humanity.
- Phases 3–6 have offline implementations. Live Twilio calls, live Bedrock quality/cost, DynamoDB TTL and concurrent-write behavior, and judge-device end-to-end checks remain unverified.
