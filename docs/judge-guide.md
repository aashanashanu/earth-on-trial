# Judge guide

This guide explains the project, shows where to inspect its implementation, and records the evidence available as of December 15, 2026. The project owner confirms that live provider behavior and public call access are working; this has not been independently retested in this documentation update.

## Project summary

EARTH: ON TRIAL is a voice-first fictional experience for people interested in speculative storytelling and ethical debate. A caller argues for humanity before VEX-9, an alien evaluator. Twilio Conversation Relay handles the live voice channel; Amazon Nova 2 Lite drives dialogue and structured evidence analysis; application code validates that analysis and deterministically updates the shared Humanity Report. A React dashboard displays the verdict and evidence trail.

The project is intended as a memorable interactive character, not a general-purpose assistant. Its score is fictional narrative state, not a scientific measure or a real-world recommendation.

## How to inspect and run locally

Requirements: Node.js 22+ and npm. Local tests do not require provider credentials and do not make AWS or Twilio requests.

```sh
npm ci
npm test
npm run typecheck
npm run dev:api
```

In another terminal:

```sh
npm run dev:dashboard
```

The API health endpoint is `http://localhost:3000/health`. Follow [development](development.md), [API reference](api.md), and [Twilio setup](twilio-setup.md) for configuration. A live phone/browser call requires an approved Twilio account, public HTTPS/WSS endpoints, credentials, and Bedrock access. The owner confirms the phone number is configured and public access works; the number, hosted link, and access details are intentionally not included in this repository.

Useful implementation paths:

- Twilio webhooks and local call flow: `apps/api/src/app.ts`, `apps/api/src/voiceRelay.ts`
- Serverless handlers and temporary call state: `apps/api/src/lambda*.ts`
- Model dialogue and evidence: `apps/api/src/bedrockDialogue.ts`, `apps/api/src/bedrockEvidenceModel.ts`
- Evidence validation and deterministic scoring: `apps/api/src/evidence.ts`, `apps/api/src/beliefEngine.ts`
- Persistence and report API: `apps/api/src/reportRepository.ts`
- Dashboard: `apps/dashboard/src/main.tsx`
- Architecture and deployment: [architecture](architecture.md), [infrastructure](infrastructure.md)

## Readiness against the published requirements

| Requirement | Current evidence | Status |
| --- | --- | --- |
| Working real-time voice agent using a supported Twilio voice product | Conversation Relay phone and browser paths are implemented, including interruption and call-control handling. The owner confirms live provider behavior is working. | Implemented; owner-confirmed live |
| Written description of purpose, audience, and Twilio use | Project summary above and [README](../README.md) | Present |
| Public source repository with an open-source license | [LICENSE](../LICENSE) is present. Repository visibility and license placement on the hosting page have not been checked here. | Partially verified |
| Public YouTube video under three minutes | The owner confirms a video has been created; its public URL, visibility, and duration are not recorded here. | Created; publication details need confirmation |
| Testing access by phone number or hosted call trigger, plus any required login details | The owner confirms a phone number is configured and public access works. Access details are not included in this repository. | Owner-confirmed; provide details through the submission |
| Optional architecture write-up | [Architecture](architecture.md) and [infrastructure guide](infrastructure.md) describe the application and cloud design. | Present |

**Conclusion:** the owner reports that the live service and public access work, and that a video has been created. The repository does not include the public recording URL, number, or judge access details, and does not independently verify them. Confirm the recording is public and under three minutes, put access details in the designated submission fields, and verify repository visibility/license placement and event rules.

## Judging criteria crosswalk

| Criterion | What the implementation offers | Evidence still needed |
| --- | --- | --- |
| Technological implementation | Conversation Relay integration, Bedrock dialogue/evidence paths, constrained model responses, deterministic scoring, DynamoDB repository, and serverless deployment code. The owner confirms live provider behavior works. | Record measured latency, persistence, and recovery evidence if these were not included in the live checks. |
| Design | VEX-9 persona, experiment-specific questions, bounded calls, browser controls, and a read-only report. | The owner confirms public call access works; the guide does not record specific observations of pacing, voice fit, or graceful failure behavior. |
| Potential impact | A clear fictional audience and a shared report that makes the conversation's consequences visible. | Evidence from real users that the experience is memorable and compelling; no audience validation is documented. |
| Innovation / idea | The caller's argument becomes evidence in an evolving fictional trial rather than a generic phone chatbot. | A live interaction showing the concept works end to end; no comparative originality claim is made. |
| Presentation | The project has setup, API, architecture, privacy, operations, and this evaluation guide. The owner confirms a video has been created. | Verify that it is public, under three minutes, and linked in the listing; complete the written fields. |

## Evaluation walkthrough

When evaluating the live service, use this sequence:

1. Open the hosted dashboard or dial the published number; verify VEX-9 introduces the trial and asks one focused question.
2. Give a specific, thoughtful defense and allow VEX-9 to respond. Try an interruption and a brief pause.
3. Open the Humanity Report. Confirm the new evidence, counterargument/anomaly details, and bounded score change reflect the actual call.
4. End the call; confirm the report remains readable and no caller identity, phone number, transcript, or credential is exposed.

Do not use a pre-populated report as evidence of a live interaction. The scoring indicators are fictional and deterministic; model output is not allowed to set them directly.

## Listing text

**Short description:** EARTH: ON TRIAL is a voice-first science-fiction experience where callers defend humanity to VEX-9, an alien evaluator. Twilio Conversation Relay powers the live conversation; Amazon Nova 2 Lite analyzes qualifying arguments, and deterministic application logic updates a shared Humanity Report.

**Submission fields to confirm:** public repository URL; public phone number or hosted call link and securely provided access details; public YouTube recording shorter than three minutes; contact address for privacy requests. Confirm the recording is public and within the limit. Verify repository visibility, license display, eligibility, and the final event rules before submission.

For the authoritative current event overview, see [Twilio's event page](https://twilio.devpost.com/), [official rules](https://twilio.devpost.com/rules), and [resources](https://twilio.devpost.com/resources). The rules page returned HTTP 403 to this documentation check; confirm its requirements directly before submitting. The overview lists a January 25, 2027 deadline, and the FAQ says a public service must remain available free of charge through the judging period ending February 16, 2027. Recheck dates and terms because they may change.

## Safety, privacy, and cost notes

The owner confirms live provider behavior and public call access work. This update did not independently repeat those checks; local tests still use mocks and do not assess Bedrock cost, DynamoDB TTL/concurrent writes, deployed recovery, or sustained reliability. Provider alerts and configured call/rate limits are not guaranteed spending ceilings. Review [security and privacy](security-privacy.md) before broader use.
