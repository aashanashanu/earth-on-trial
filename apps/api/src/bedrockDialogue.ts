import {
  BedrockRuntimeClient,
  ConverseStreamCommand,
  type Message,
} from '@aws-sdk/client-bedrock-runtime';
import type { DialogueMessage, DialogueModel } from './voiceRelay.js';

const maxOutputTokens = 160;
const maxAttempts = 2;

function toBedrockMessages(messages: DialogueMessage[]): Message[] {
  return messages.map((message) => ({
    role: message.role,
    content: [{ text: message.content }],
  }));
}

function waitBeforeRetry(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 200);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function createBedrockDialogueModel(): DialogueModel {
  let client: BedrockRuntimeClient | undefined;
  let clientRegion: string | undefined;

  return {
    async *streamResponse(input): AsyncGenerator<string> {
      const region = process.env.AWS_REGION;
      const modelId = process.env.BEDROCK_MODEL_ID;
      if (!region || !modelId) {
        throw new Error('AWS_REGION and BEDROCK_MODEL_ID are required for dialogue');
      }
      if (!client || clientRegion !== region) {
        client = new BedrockRuntimeClient({ region, maxAttempts: 1 });
        clientRegion = region;
      }

      let outputStarted = false;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        try {
          const response = await client.send(new ConverseStreamCommand({
            modelId,
            system: [{ text: input.systemPrompt }],
            messages: toBedrockMessages(input.messages),
            inferenceConfig: {
              maxTokens: maxOutputTokens,
              temperature: 0.6,
            },
          }), { abortSignal: input.signal });

          if (!response.stream) throw new Error('Bedrock returned no response stream');
          for await (const event of response.stream) {
            if (input.signal.aborted) throw input.signal.reason;
            const text = event.contentBlockDelta?.delta?.text;
            if (text) {
              outputStarted = true;
              yield text;
            }
          }
          if (!outputStarted) throw new Error('Bedrock returned an empty response');
          return;
        } catch (error) {
          if (input.signal.aborted || outputStarted || attempt + 1 >= maxAttempts) throw error;
          await waitBeforeRetry(input.signal);
        }
      }
    },
  };
}
