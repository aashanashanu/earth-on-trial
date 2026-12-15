# Twilio setup

This guide configures inbound phone and browser calls through Twilio Conversation Relay. Console labels may change; follow the linked Twilio documentation if they differ.

## Before you begin

- Use the same Twilio account for the phone number, API key, TwiML App, and credentials below. Check account eligibility and available credit.
- Check current [Conversation Relay and voice pricing](https://www.twilio.com/en-us/products/conversational-ai/pricing), AWS/Bedrock pricing, and obtain approval before billable use. Configure and monitor provider-side usage alerts or circuit breakers; alerts alone are not spending caps. See [security and cost controls](security-privacy.md).
- Deploy the API behind a public HTTPS/WSS origin. For the AWS deployment, obtain it with `terraform -chdir=infrastructure/aws output -raw public_url`. Below, replace `<PUBLIC_BASE_URL>` with that origin, without a trailing slash. For local testing, use an HTTPS/WSS tunnel and set `PUBLIC_BASE_URL` to its exact public origin.
- Set up AWS Bedrock model access and credentials; the live dialogue and evidence evaluator invoke Bedrock. Configure the repository and DynamoDB as described in the [README](../README.md#phase-5-report-persistence).
- Have a voice-capable Twilio phone number. Acquiring a number may incur charges. Trial accounts have [calling restrictions](https://www.twilio.com/docs/usage/trials/try-out-voice), including verified-number requirements.

Do not expose the voice demo publicly until independent cost controls and restart/multi-instance recovery are in place. The application limits are best-effort; rejected calls may still incur charges.

## 1. Enable Conversation Relay

In Twilio Console, go to **Communications → Voice → Settings → Privacy & Security**, review and accept the predictive and generative AI/ML features addendum for Conversation Relay, and save. See [Twilio onboarding](https://www.twilio.com/docs/voice/conversationrelay/onboarding) for the current steps and requirements.

## 2. Configure the inbound phone number

1. In Twilio Console, open **Phone Numbers → Manage → Active numbers** and select the voice-capable number.
2. Under **Voice Configuration**, configure the primary incoming-call method as **Webhook** / **Use Webhooks**.
3. Set the URL to `<PUBLIC_BASE_URL>/voice/inbound`, select **HTTP POST**, and save.
4. If a secondary method is required, use a separate TwiML Bin that says the service is unavailable and hangs up. Do not point the fallback to the same API URL.

The app validates Twilio signatures and checks that the called number matches `TWILIO_PHONE_NUMBER`. Its TwiML supplies the signed WebSocket endpoint and call-status action; do not replace them with a general-purpose public WebSocket. See [Twilio's incoming call setup](https://www.twilio.com/docs/voice/tutorials/how-to-respond-to-incoming-phone-calls).

Conversation Relay uses Amazon Polly's Matthew neural voice, with SSML prosody set to 85% speed for VEX-9's spoken responses.

## 3. Configure browser calling

Skip this section if only phone calls are needed.

1. In Twilio Console, open **Voice → Manage → TwiML Apps** and create an app with a recognizable name.
2. Set its **Voice Request URL** to `<PUBLIC_BASE_URL>/voice/browser`, set the method to **POST**, and save. Record its **App SID** (`AP...`) for `TWILIO_TWIML_APP_SID`. Do not assign this browser-specific route as the phone number's incoming webhook.
3. Under **Account → API keys & tokens**, create a **Standard** API key for the same Twilio account and appropriate region. Record its **Key SID** (`SK...`) and securely save the secret when it is displayed. The secret is needed for `TWILIO_API_KEY_SECRET`; if lost, create a new key. See [Twilio API keys](https://www.twilio.com/docs/iam/api-keys/keys-in-console).
4. Generate a strong random `DEMO_ACCESS_KEY` and distribute it only through a secure channel to authorized testers. The dashboard prompts for this key to request a short-lived browser token and saves it in browser local storage; avoid shared devices or clear that storage afterward. It is not a Twilio credential or a user account.

The issued token is scoped to the configured TwiML App. The application does not accept an arbitrary destination number.

## 4. Configure application credentials

Find the **Account SID** (`AC...`) and **Auth Token** in the Twilio Console. Never paste credentials into chat, Git, tickets, or logs. For local development, place the applicable values in the ignored `.env`; do not commit it.

For the AWS deployment, open **Systems Manager → Parameter Store** in the deployed AWS region. Create each applicable parameter under `/<deployment-name>/secrets/` as a **Standard SecureString**, using the default AWS-managed `aws/ssm` KMS key. Enter single-line values directly in the console.

| Parameter suffix | Value | Needed for |
| --- | --- | --- |
| `TWILIO_ACCOUNT_SID` | Twilio Account SID (`AC...`) | Phone and browser |
| `TWILIO_AUTH_TOKEN` | Twilio Auth Token | Phone and browser |
| `TWILIO_PHONE_NUMBER` | Twilio phone number in E.164 format, e.g. `+15551234567` | Phone |
| `TWILIO_API_KEY_SID` | Twilio API Key SID (`SK...`) | Browser |
| `TWILIO_API_KEY_SECRET` | Secret for that API key | Browser |
| `TWILIO_TWIML_APP_SID` | TwiML App SID (`AP...`) | Browser |
| `DEMO_ACCESS_KEY` | Strong random browser access key | Browser |

For example, the default deployment name gives the full parameter name `/earth-on-trial/secrets/TWILIO_ACCOUNT_SID`. The prefix is also available with `terraform -chdir=infrastructure/aws output -raw secret_parameter_prefix`. The public URL is a separate Terraform-managed SSM parameter; do not put it in the secrets path. AWS region, Bedrock model, table names, and call limits are supplied by the deployment configuration.

Restart the AWS API after adding or rotating values. This interrupts active calls and clears in-memory call state:

```sh
aws ssm send-command --region us-east-2 \
  --instance-ids "$(terraform -chdir=infrastructure/aws output -raw api_instance_id)" \
  --document-name AWS-RunShellScript \
  --parameters 'commands=["systemctl restart earth-api"]'
```

Replace the region if necessary. Check the command status in **Systems Manager → Run Command**. Runtime secrets are fetched on service start and stored in a root-only file on the instance; they are not stored in Terraform state.

## 5. Check and test

Before any calls, check `<PUBLIC_BASE_URL>/health` and the dashboard. Health only checks API liveness; it does not prove Twilio, WebSockets, Bedrock, or DynamoDB are working.

After explicit approval for billable testing and after configuring cost controls:

1. Place a short inbound call from an allowed number; confirm the VEX-9 greeting, a spoken response, interruption handling, and a clean end.
2. Open the dashboard in a supported browser, allow microphone access, enter the demo access key, and start and end a browser call.
3. Give a meaningful defense and check that evidence and the report update. Check Twilio and AWS usage, logs, latency, and cost without copying private data or credentials.

Record observed results rather than marking live checks complete based on local tests. For failures, check the exact public URL and POST method, signature/auth token, account and trial restrictions, Bedrock access, and the [operations troubleshooting guide](operations.md#troubleshooting). Use [Twilio Usage Triggers](https://www.twilio.com/docs/usage/api/usage-trigger) and provider controls to monitor or restrict usage; a trigger needs an appropriate callback and is not itself a hard stop.
