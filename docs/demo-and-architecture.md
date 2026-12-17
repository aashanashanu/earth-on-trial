# Demo script and architecture

## Demo script

**Preparation:** Open the dashboard and ensure browser calling is configured. Do not share private information: summaries may appear on the public report. Live calls can incur charges.

### 1. Introduce the project

**[Show the dashboard overview.]**

**Say:**

> Earth: On Trial is a voice-first science-fiction experience. Humanity is being evaluated by an alien called VEX-9, and anyone can call to share a perspective in humanity's defense.
>
> The interesting twist is that the trial can change the judge. Selected testimony becomes evidence in a shared fictional Humanity Report.

### 2. Make a call

**[Click "Call VEX-9 — defend humanity." Allow microphone access and enter the access key if prompted.]**

**Say:**

> I'll speak with VEX-9 directly from the browser. Each call explores one of three themes: human connection, helping strangers, or choosing between immediate and long-term rewards.

**[Listen to VEX-9's question. Respond naturally; for example, if asked about helping strangers:]**

**Say to VEX-9:**

> People often help strangers because they recognize that someone else's suffering matters, even when there's nothing to gain. After a disaster, volunteers may bring food and supplies to people they've never met.

**[Let VEX-9 respond, then end the call.]**

**Say:**

> VEX-9's response is generated live, so the exact conversation will vary. A completed answer may be evaluated as evidence, but an update isn't guaranteed.

### 3. Explain the dashboard

**[Return to the report; use the refresh button if needed.]**

**Say:**

> At the top is the current fictional verdict. These two indicators show confidence in humanity and confidence in the evaluator's assessment. They're storytelling metrics, not real measurements of humanity.
>
> Here we can see the total calls and validated evidence. The latest experiment identifies the theme most recently explored.
>
> The latest evidence card shows a summary of the caller's argument, VEX-9's counterargument, and any change to the scores. An "assumption challenged" label means the evaluator identified an anomaly.
>
> Below that, the Trial Record is the evidence archive. The report refreshes automatically, and we can also refresh it manually.

**[If no evidence appears:]**

**Say:**

> This report doesn't have a new validated item to show yet. Not every answer becomes evidence.

**[Close on the overview.]**

**Say:**

> Earth: On Trial turns a conversation into a shared, evolving story about how we judge humanity—and how new evidence can challenge the judge.

## Architecture

```mermaid
flowchart LR
    P[Phone caller] --> T[Twilio Voice]
    B[Browser dashboard] -->|Voice SDK| T
    T -->|signed webhook| A[HTTP API / Lambda]
    A -->|Conversation Relay TwiML| T
    T <-->|speech and streamed text| W[WebSocket API]
    W --> R[WebSocket Lambda]
    R --> Q[SQS FIFO]
    Q --> L[Relay worker Lambda]
    L -->|dialogue + separate evidence evaluation| AI[Amazon Bedrock / Nova 2 Lite]
    L -->|response frames| W
    L --> D[(DynamoDB)]
    B -->|report and evidence APIs| A
    A --> D
```

### Voice and AI flow

1. **Entry:** A caller uses a Twilio phone number or the dashboard's Twilio Voice SDK. Browser calling first obtains a short-lived token using the configured access key.
2. **Admission:** Twilio sends a signed webhook to the API. After signature and call-limit checks, the API returns TwiML connecting the call to **Conversation Relay**.
3. **Conversation:** Conversation Relay handles speech interaction and exchanges messages over WebSocket. In the AWS architecture, a WebSocket Lambda queues frames in SQS FIFO; a relay worker processes them and streams Bedrock-generated text back for speech playback. The worker maintains bounded conversation context and handles interruptions.
4. **Evidence:** A separate Bedrock evaluation examines eligible completed caller turns. Application code validates its structured output; invalid results do not update the report. Deterministic application logic—not the conversational model—calculates score changes and stores evidence in DynamoDB.
5. **Dashboard:** The React dashboard reads report and evidence endpoints, displays the verdict, indicators and archive, and refreshes automatically.

The "tools" here are application services—the relay, evidence validator, scoring logic and repository—not model-invoked function tools. Locally, the Fastify API handles the WebSocket directly; the diagram shows the intended AWS deployment.

**Privacy and safeguards:** Webhooks and the WebSocket handshake are signature-checked. Report summaries are public and sanitization is best-effort; short-lived serverless conversation context and queued speech text are temporarily stored. Application call limits are best-effort, not guaranteed spending caps.

See the [architecture](architecture.md), [Twilio setup](twilio-setup.md), and [security and privacy](security-privacy.md) guides for more detail.
