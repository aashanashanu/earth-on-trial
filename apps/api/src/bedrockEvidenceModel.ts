import {
  BedrockRuntimeClient,
  ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type { RawEvidenceModel } from './evidence.js';

export function createBedrockEvidenceModel(): RawEvidenceModel {
  let client: BedrockRuntimeClient | undefined;
  let clientRegion: string | undefined;

  return {
    async generate({ prompt, signal }): Promise<string> {
      const region = process.env.AWS_REGION;
      const modelId = process.env.BEDROCK_MODEL_ID;
      if (!region || !modelId) {
        throw new Error('AWS_REGION and BEDROCK_MODEL_ID are required for evidence evaluation');
      }
      if (!client || clientRegion !== region) {
        client = new BedrockRuntimeClient({ region, maxAttempts: 1 });
        clientRegion = region;
      }

      const response = await client.send(new ConverseCommand({
        modelId,
        messages: [{ role: 'user', content: [{ text: prompt }] }],
        inferenceConfig: { maxTokens: 500, temperature: 0 },
      }), { abortSignal: signal });
      const text = response.output?.message?.content
        ?.flatMap((block) => ('text' in block && block.text ? [block.text] : []))
        .join('');
      if (!text) throw new Error('Bedrock returned an empty evidence response');
      return text;
    },
  };
}
