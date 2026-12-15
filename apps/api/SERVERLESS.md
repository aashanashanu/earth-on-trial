# Serverless runtime

The AWS deployment uses four bundled Lambda entrypoints:

- `src/lambdaHttp.handler` handles health/report requests, signed Twilio HTTP
  webhooks, browser token issuance, and durable call admission.
- `src/lambdaWebSocket.handler` authenticates the Twilio WebSocket handshake and
  sends connect/message/disconnect frames to the SQS FIFO relay queue.
- `src/lambdaRelayWorker.handler` restores bounded session context, processes
  relay events, invokes Bedrock, persists evidence, and posts replies through
  API Gateway Management API.
- `src/lambdaEndCall.handler` is invoked by a Step Functions Standard execution
  at the configured call deadline.

The HTTP and WebSocket Lambdas use API Gateway payload formats. The ZIP is
created from the API workspace with `npm run package:lambda
--workspace=@earth-on-trial/api`; Terraform expects it at
`apps/api/dist/lambda.zip`. Dependencies are bundled into each entrypoint.

## Call safety and transient state

The `state` DynamoDB table stores atomic call reservations in fixed concurrency
slots, one-use browser grants, and rate-limit counters. Call records are keyed
by a SHA-256 hash of the Twilio CallSid. The minimum transient mapping from a
call record to the raw CallSid is retained only while the call is active so the
deadline handler can end it. Step Functions receives the hashed call key and an
absolute deadline, never the raw SID. Terminal status handling stops the
workflow and releases the slot; the deadline handler releases it only after
Twilio confirms a terminal status. Failures retain the slot and are retried
rather than admitting extra calls.

Active dialogue is stored separately in `state`, bounded to eight messages and
1,200 characters per message. It is deleted on WebSocket disconnect and by the
deadline handler. A fallback DynamoDB TTL is set for the call deadline plus
five minutes, but TTL deletion is asynchronous and can take longer. The HTTP
API explicitly deletes session state on disconnect/deadline; DynamoDB TTL is a
fallback, not a hard physical-deletion guarantee.

Relay frames are queued for ordered processing and may contain caller speech.
The WebSocket handler replaces the raw CallSid in setup frames with its hashed
call key before enqueueing. Both FIFO queues use 300-second message retention;
the worker rejects frames that are older than five minutes or whose call is no
longer active. Do not log SQS bodies or relay utterances. Dead-letter messages
are not automatically replayed.

The Step Functions Standard workflow waits to the absolute deadline in
seconds-level precision and invokes the end-call handler. It uses hashed state
only. This is pay-per-transition, but neither Lambda nor provider failures can
be a hard spend ceiling. The local Fastify call guard and its in-process
silence timers remain for local development; they are not used for serverless
admission or deadlines. In particular, Lambda invocations do not preserve
silence timers between relay frames.

## Configuration and validation

Terraform supplies DynamoDB table names, call limits, Bedrock model ID, queue
URL, API Gateway management endpoint, state-machine ARN, and Parameter Store
parameter names. Lambda loads the Twilio credentials and browser access key from SSM
SecureString parameters and refreshes the cache within five minutes of active
use. No credentials belong in Git, Terraform variables, or GitHub Actions
variables.

Unit tests and type checks do not verify live Twilio signatures, API Gateway
WebSocket callbacks, SQS delivery, Bedrock behavior, or AWS retention timing.
Do not apply Terraform or enable live calls without reviewing the migration
plan and obtaining approval for the associated costs.
