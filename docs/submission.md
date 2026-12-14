# Hackathon submission checklist

This checklist packages the offline-complete project. Live provider and judge checks remain explicit gates and must not be marked complete from local tests.

## Before submission

- Recheck the current Twilio Devpost overview, rules, resources, Track 2 requirements, submission limit, and account-credit terms.
- Confirm the public repository is readable to judges and contains the existing open-source license.
- Confirm the repository contains no `.env`, API keys, Twilio secrets, AWS credentials, private phone numbers, or full transcripts.
- Confirm the README has fresh setup, architecture, testing, live configuration, privacy, cost, and known-limitations instructions.
- Publish a public project/repository contact address for privacy and deletion requests.
- Configure Twilio and AWS usage alerts or limits **before** any judge traffic.

## Judge access

- Test the published phone number from a clean phone and a clean browser.
- Verify the browser access key is given to judges through a secure submission field or live demo page, not committed to the repository.
- Confirm HTTPS/WSS, `/health`, `/api/report`, the dashboard, and call status callbacks work on the public deployment.
- Record a short live call and show the evidence and Humanity Report update; do not pre-populate or hard-code post-call values.
- Test a graceful call end and verify no caller identity, phone number, transcript, or credential appears in the dashboard or public APIs.

## Demo video

Record an original, factual demo under the current official duration limit. Rehearse a target of 2:45.

1. Start with VEX-9 speaking in the live call within the first 10–15 seconds.
2. Present one of the three experiments and give one meaningful caller defense.
3. Show VEX-9 challenge or cross-examine the argument.
4. Update the dashboard and explain the humanity/evaluator indicators and evidence record.
5. End with the trial's closing theme and show the public phone/browser access plus repository.

Do not show secrets, account screens, private caller data, or a fabricated report result. State clearly that the scores are fictional narrative indicators.

## Submission text

- Working project name and tagline.
- Track 2 category and distinctive VEX-9 character.
- Short architecture summary: Twilio Conversation Relay, Nova 2 Lite, deterministic scoring, DynamoDB, and React.
- Public phone number or permitted browser call trigger.
- Demo video link.
- Public repository link.
- Setup and privacy links.
- Known limitations, including that local tests do not prove live provider or cost behavior.
