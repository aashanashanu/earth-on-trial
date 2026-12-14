# Security, privacy, and cost controls

This project is a hackathon MVP, not a production-hardened calling service. The [requirements](../Project_Requirement_Doccument.md) prohibit storing raw audio, full transcripts, caller numbers, or credentials in project persistence. Obtain explicit approval before provisioning or making billable Twilio, Bedrock, hosting, or AWS calls.

## Trust boundaries and controls

| Boundary | Current control | Important limitation |
| --- | --- | --- |
| Browser to API | Browser token endpoint requires `DEMO_ACCESS_KEY`; shared per-process rate limit of 10 requests/minute. | The report endpoints are public; the key is not a user account, and any client can exhaust the shared limit. |
| Twilio to API | Signed HTTP webhooks and signed Conversation Relay WebSocket handshake; configured TwiML App and phone-number checks. | Signature validation does not prevent charges incurred before webhook rejection. |
| Calls and model use | Single-process concurrency/duration guard; bounded dialogue and evidence timeouts and model output. | Guards are best-effort, lost on restart, and not shared across instances; retries, crashes, and Twilio failures can defeat them. |
| Internet to AWS | CloudFront provides HTTPS/WSS; EC2 has no public IP and S3 blocks public access. | CloudFront-to-EC2 uses HTTP over the private VPC-origin path. The EC2 security group allows the CloudFront managed prefix list, not only this distribution. |
| GitHub to AWS | Optional OIDC role trusts an exact repository/`main` environment subject and uses resource-scoped deployment permissions. | Anyone able to use that environment can exercise the role, including running commands on the API instance. Restrict its deployment branch policy to `main` and protect `main`. |
| API to AWS | EC2 instance role, IMDSv2, SSM SecureString parameters, encrypted root volume. | The host and authorized operators can access runtime secrets; do not treat a compromised host as isolated from credentials. |

Set a strong random demo key and provider-side Twilio usage alerts or circuit breakers. Do not expose the voice demo publicly until independent cost controls and restart/multi-instance recovery are in place. AWS and Twilio billing alerts are notifications, not a spending ceiling.

## Data handling

- Conversation Relay processes caller speech through Twilio; the API keeps bounded dialogue history in process memory for an active session and sends relevant text to Bedrock. Closing the session discards that in-memory history.
- The API persists hashed call IDs, call timing/status, evaluator-generated summaries and evidence, report scores, and timestamps. Evidence IDs derive from a hashed call ID and turn index. Hashes are pseudonymous identifiers, not a guarantee of anonymity.
- The evaluator is instructed not to copy private details. Application sanitization removes recognized email, phone, and credential-like patterns from evidence text; it is **best-effort**, not a comprehensive personal-data or secret detector. Review what the public report may expose before live use.
- DynamoDB records use 30-day `expiresAt` values. Reads filter expired call and evidence records even before asynchronous DynamoDB TTL deletion. TTL is not an immediate physical-deletion guarantee.
- Application code does not intentionally persist or log full transcripts or audio. Fastify request metadata and provider, infrastructure, or diagnostic logs may contain other sensitive information. Review Twilio and Bedrock data handling and invocation-logging settings before enabling live use; do not enable prompt or transcript retention without an approved policy.

## Public privacy notice and deletion

By using the public voice or browser trial, callers consent to a short, fictional experiment summary and associated report evidence being processed and retained for up to 30 days. The application does not intentionally store raw audio, full transcripts, caller phone numbers, or credentials. Call identifiers are stored only as SHA-256 hashes.

Automatic deletion is the default: report, call-summary, and evidence records expire 30 days after creation. Application reads exclude expired records while DynamoDB TTL cleanup is pending. Provider-side Twilio, Bedrock, AWS log, backup, and alert data may follow separate retention policies outside application control.

Before public launch, publish a repository or project contact address for deletion requests. An operator should verify the request sufficiently to locate a hashed call record, then delete the matching call and evidence records from DynamoDB or tear down the table. Callers should not submit full transcripts or private information with a deletion request.

## Secrets and response

Use the local ignored `.env` or AWS SSM SecureString parameters; do not commit secrets, place them in Terraform state or GitHub variables, or paste them into tickets or logs. For AWS, use temporary IAM credentials through the instance role and GitHub OIDC rather than long-lived access keys. Rotate compromised credentials at the provider, update the SSM parameter, and restart the API through an approved maintenance window.

If calls or usage look unexpected, follow the [operations stop procedure](operations.md#stop-recover-and-tear-down), inspect provider usage, and preserve only appropriately redacted diagnostics. Review provider-side data and log retention separately; application TTL does not control Twilio, Bedrock, backups, or external logging.

## Outstanding validation

Live Twilio signatures, browser and phone calls, Bedrock quality/cost, DynamoDB retention and concurrent writes, deployed WebSockets, and recovery remain unverified. Complete the approved end-to-end checks and a security review before judge access or broader exposure.
