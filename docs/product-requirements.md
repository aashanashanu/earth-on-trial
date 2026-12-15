# Product requirements

## Purpose

EARTH: ON TRIAL is a voice-first fictional experience. Callers defend humanity before VEX-9, an extraterrestrial evaluator. A separate evidence evaluator summarizes qualifying answers, and deterministic rules update a shared Humanity Report.

## User experience

- Support inbound phone calls and browser calling through Twilio Conversation Relay.
- Keep VEX-9 in character, ask one focused question at a time, and handle turn-taking, interruptions, timeouts, and call endings.
- Choose from three curated experiments and evaluate only completed, sufficiently substantial caller turns.
- Validate model output before recording evidence; model-generated scores must never directly alter report indicators.
- Show the current verdict, paired fictional indicators, recent evidence, counterarguments, and anomalies in a read-only dashboard.
- Make loading, empty, unavailable, stale, and in-memory storage states distinguishable.

## Functional requirements

- Use Amazon Nova 2 Lite for dialogue and evidence analysis when live model access is configured.
- Bound model input/output, retry work, call duration, concurrency, and browser-token issuance.
- Compute report changes in application code with a deterministic, tested belief engine.
- Persist shared call summaries and evidence in DynamoDB when configured; use explicitly labeled in-memory storage only for non-production development.
- Expose read-only report endpoints. Do not expose a public reset or administrative control.
- Require a configured browser access key before issuing a short-lived Twilio browser token.

## Privacy and operational requirements

- Do not persist raw audio, full caller transcripts, caller phone numbers, or credentials in report records.
- Keep active-call dialogue context bounded and temporary; remove it on disconnect or deadline, with TTL as a delayed-cleanup fallback.
- Retain report, call-summary, and evidence records for no longer than 30 days.
- Keep secrets in ignored local configuration or AWS Systems Manager SecureString parameters, never in source control or Terraform variables/state.
- Treat provider alerts and application call limits as best-effort safeguards, not spending caps. Obtain approval before any billable provider calls or cloud provisioning.
- Provide clear setup, API, architecture, operations, privacy, and known-limitations documentation.

## Acceptance conditions

1. A phone or browser call can complete an interactive voice exchange with VEX-9.
2. A qualifying answer produces validated evidence and a bounded deterministic report change.
3. The shared report is persisted and reflected by the dashboard.
4. Automated tests cover the scoring rules, API behavior, access control, call safeguards, and serverless handlers.
5. Public access, privacy behavior, provider costs, retention, and recovery are verified before the service is described as live.

## Out of scope

User accounts, multiple personas, multiplayer, 3D environments, extensive analytics, raw audio storage, unrestricted agent tools, and model-controlled score changes.
