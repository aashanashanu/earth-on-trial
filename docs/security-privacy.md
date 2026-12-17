# Security, privacy, and cost controls

This project is an MVP, not a production-hardened calling service. The [product requirements](product-requirements.md) prohibit storing raw audio, full transcripts, caller numbers, or credentials in report persistence. The serverless deployment has an approved exception for bounded, short-lived dialogue context needed during an active call. Obtain explicit approval before provisioning or making billable Twilio, Bedrock, hosting, or AWS calls.

## Trust boundaries and controls

| Boundary | Current control | Important limitation |
| --- | --- | --- |
| Browser to API | Browser token endpoint requires `BROWSER_ACCESS_KEY`; local requests use a shared process limit and serverless requests use a DynamoDB-backed limit of 10 requests/minute. | The report endpoints are public; the key is not a user account, and any client can exhaust the shared limit. |
| Twilio to API | Signed HTTP webhooks and signed Conversation Relay WebSocket handshake; configured TwiML App and phone-number checks. | Signature validation does not prevent charges incurred before webhook rejection. |
| Calls and model use | Serverless call/session state is stored in DynamoDB; relay messages are ordered through SQS FIFO; model output is bounded. | Controls remain best-effort. Twilio or AWS failures, retries, and unexpected concurrency can still incur charges. |
| Internet to AWS | CloudFront serves the private S3 dashboard and HTTP API; API Gateway exposes the Twilio WebSocket; S3 public access is blocked. | Report and webhook endpoints are public. Twilio signature checks and call admission do not prevent charges before a webhook is rejected. |
| GitHub to AWS | Optional OIDC role trusts an exact repository/`main` environment subject and has scoped Lambda, S3, and CloudFront deployment permissions. | Anyone able to use that environment can exercise the role. Restrict its deployment branch policy to `main` and protect `main`. |
| Lambda to AWS | Lambda execution roles, DynamoDB, SSM SecureString parameters, Bedrock, and API Gateway Management API permissions. | A compromised function or overly broad execution role can expose the secrets and state accessible to that role. Keep policies and logs narrowly scoped. |

Set a strong random browser access key and provider-side Twilio usage alerts or circuit breakers. AWS and Twilio billing alerts are notifications, not a spending ceiling.

## Data handling

- Conversation Relay processes caller speech through Twilio. The local API keeps bounded dialogue history in process memory. The serverless deployment temporarily stores bounded active-call dialogue context in DynamoDB and queued relay frames in SQS so independent Lambda invocations can continue the conversation. SQS and its dead-letter queue each use 300-second message retention; the worker rejects frames older than five minutes. Session state is explicitly deleted on disconnect and by the deadline handler. A fallback TTL is set to the call deadline plus five minutes, but DynamoDB TTL cleanup is asynchronous and physical deletion can take longer.
- The raw Twilio CallSid is retained only in the transient call-control item while a call is active, because Twilio requires it to terminate the call. The WebSocket handler replaces the SID in setup frames with its hash before SQS enqueueing; Step Functions also receives only the hashed call key. The raw SID is removed after terminal confirmation. Caller phone numbers are not stored in these items.
- The API persists hashed call IDs, call timing/status, evaluator-generated summaries and evidence, report scores, and timestamps. Evidence IDs derive from a hashed call ID and turn index. Hashes are pseudonymous identifiers, not a guarantee of anonymity.
- The evaluator is instructed not to copy private details. Application sanitization removes recognized email, phone, and credential-like patterns from evidence text; it is **best-effort**, not a comprehensive personal-data or secret detector. Review what the public report may expose before live use.
- Report, call-summary, and evidence records use 90-day `expiresAt` values. In December 2026, still-active records created under the previous 30-day policy were extended to 90 days; expired records were not restored. Reads filter expired call and evidence records even before asynchronous DynamoDB TTL deletion. TTL is not an immediate physical-deletion guarantee.
- Application code does not persist raw audio or full transcripts to report records and must not log utterance text or queue bodies. The serverless dialogue context and queued prompts are temporary storage of caller and assistant text, limited to the active bounded history and queue retention described above. Fastify request metadata and provider, infrastructure, or diagnostic logs may contain other sensitive information. Review Twilio and Bedrock data handling and invocation-logging settings before enabling live use; do not enable prompt or transcript logging without an approved policy.

## Public privacy notice and deletion

By using the public voice or browser trial, callers consent to a short, fictional experiment summary and associated report evidence being processed and retained for up to 90 days. For AWS serverless calls, bounded recent dialogue context (up to eight messages, 1,200 characters per message) is temporarily stored in DynamoDB and queued relay frames may contain caller speech. The WebSocket handler replaces the raw CallSid in queued setup frames with its hash. The application explicitly deletes session state on disconnect or at the call deadline; a fallback TTL is set for the deadline plus five minutes, but DynamoDB TTL cleanup is asynchronous and may take longer. Each SQS queue uses five-minute message retention, and stale frames are rejected. A raw Twilio CallSid is temporarily held in call-control state until Twilio confirms the call has ended; it is not included in Step Functions input or report records. Do not share private information during the trial. The application does not intentionally store raw audio or full transcripts in report records, and caller numbers are not shown on the dashboard.

Automatic deletion is the default: call-summary and evidence records expire 90 days after creation, and the report state expires 90 days after its latest update. Transient session context is deleted on disconnect and by the deadline handler; its fallback TTL is deadline plus five minutes, but physical cleanup can occur later. Application reads exclude expired report records while DynamoDB TTL cleanup is pending. Provider-side Twilio, Bedrock, AWS log, backup, and alert data may follow separate retention policies outside application control.

Before public launch, publish a repository or project contact address for deletion requests. An operator should verify the request sufficiently to locate a hashed call record, then delete the matching call and evidence records from DynamoDB or tear down the table. Callers should not submit full transcripts or private information with a deletion request.

## Secrets and response

Use the local ignored `.env` or AWS SSM SecureString parameters; do not commit secrets, place them in Terraform state or GitHub variables, or paste them into tickets or logs. For AWS, use temporary IAM credentials through Lambda execution roles and GitHub OIDC rather than long-lived access keys. Rotate compromised credentials at the provider and update the SSM parameter.

If calls or usage look unexpected, follow the [operations stop procedure](operations.md#stop-recover-and-tear-down), inspect provider usage, and preserve only appropriately redacted diagnostics. Review provider-side data and log retention separately; application TTL does not control Twilio, Bedrock, backups, or external logging.

## Validation status

The project owner confirms live provider behavior, phone calling, and public access are working. This documentation update did not independently retest those paths. Bedrock quality/cost measurements, DynamoDB retention and concurrent-write behavior, deployed recovery, and a security review are not recorded here; verify them separately before broader use. Provider alerts and application limits are not guaranteed spending ceilings.
