import { GetParametersByPathCommand, GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';

const secretNames = new Set([
  'TWILIO_ACCOUNT_SID',
  'TWILIO_AUTH_TOKEN',
  'TWILIO_PHONE_NUMBER',
  'TWILIO_API_KEY_SID',
  'TWILIO_API_KEY_SECRET',
  'TWILIO_TWIML_APP_SID',
  'BROWSER_ACCESS_KEY',
]);

export async function loadLambdaSecrets(
  client: Pick<SSMClient, 'send'> = new SSMClient({}),
): Promise<void> {
  const path = process.env.SSM_SECRETS_PATH?.replace(/\/+$/, '');
  if (!path || !path.startsWith('/')) throw new Error('SSM_SECRETS_PATH must be an absolute Parameter Store path');
  const publicParameter = process.env.SSM_PUBLIC_URL_PARAMETER;
  const websocketParameter = process.env.SSM_WEBSOCKET_URL_PARAMETER;
  if (!publicParameter?.startsWith('/') || !websocketParameter?.startsWith('/') || publicParameter === websocketParameter) {
    throw new Error('Both distinct public URL parameter names are required');
  }

  const values: Record<string, string> = {};
  let nextToken: string | undefined;
  do {
    const result = await client.send(new GetParametersByPathCommand({
      Path: path,
      Recursive: false,
      WithDecryption: true,
      NextToken: nextToken,
    }));
    for (const parameter of result.Parameters ?? []) {
      if (!parameter.Name?.startsWith(`${path}/`) || parameter.Value === undefined) continue;
      const name = parameter.Name.slice(path.length + 1);
      if (secretNames.has(name)) values[name] = parameter.Value;
    }
    nextToken = result.NextToken;
  } while (nextToken);

  const endpoints = await client.send(new GetParametersCommand({
    Names: [publicParameter, websocketParameter],
    WithDecryption: true,
  }));
  const endpointValues = new Map((endpoints.Parameters ?? []).map((parameter) => [parameter.Name, parameter.Value]));
  const publicUrl = endpointValues.get(publicParameter);
  const websocketUrl = endpointValues.get(websocketParameter);
  function validUrl(value: string | undefined, protocol: string): value is string {
    if (!value) return false;
    try {
      const url = new URL(value);
      return url.protocol === protocol && !url.username && !url.password && !url.search && !url.hash;
    } catch {
      return false;
    }
  }
  if (!validUrl(publicUrl, 'https:') || !validUrl(websocketUrl, 'wss:')) {
    throw new Error('Public URL parameters must contain valid HTTPS and WSS URLs');
  }
  for (const name of secretNames) {
    if (values[name] === undefined) delete process.env[name];
    else process.env[name] = values[name];
  }
  process.env.PUBLIC_BASE_URL = publicUrl.replace(/\/+$/, '');
  process.env.PUBLIC_WEBSOCKET_URL = websocketUrl.replace(/\/+$/, '');
}

export function createSecretInitializer(
  load: () => Promise<void>,
  now: () => number = Date.now,
  ttlMs = 300_000,
): () => Promise<void> {
  let expiresAt = 0;
  let pending: Promise<void> | undefined;
  return async () => {
    if (now() < expiresAt) return;
    if (!pending) {
      pending = load().then(() => { expiresAt = now() + ttlMs; })
        .finally(() => { pending = undefined; });
    }
    await pending;
  };
}

export const initializeLambdaSecrets = createSecretInitializer(loadLambdaSecrets);
