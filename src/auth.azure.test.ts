/**
 * Runs the real akeyless-cloud-id / @azure/identity chain against a local mock of
 * the managed-identity endpoint. On Node 18 this covers the missing
 * `globalThis.crypto`, which a mocked akeyless-cloud-id cannot catch.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { authenticate } from './auth';
import { configFromEnv } from './config';

const FAKE_AZURE_TOKEN = 'fake-managed-identity-token';

describe('authenticate: azure_ad with managed identity', () => {
  const savedEnv = { ...process.env };
  const requests: URL[] = [];
  let imds: Server;

  beforeAll(async () => {
    imds = createServer((req, res) => {
      requests.push(new URL(req.url ?? '/', 'http://imds'));
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          access_token: FAKE_AZURE_TOKEN,
          expires_in: '3600',
          expires_on: String(Math.floor(Date.now() / 1000) + 3600),
          resource: 'https://management.azure.com',
          token_type: 'Bearer',
        }),
      );
    });
    await new Promise<void>((resolve) => imds.listen(0, '127.0.0.1', resolve));
  });

  beforeEach(() => {
    // Keep the host's Azure and proxy settings out of the credential chain.
    for (const key of Object.keys(process.env)) {
      if (/^(AZURE_|IDENTITY_|MSI_|IMDS_)|_proxy$/i.test(key)) {
        delete process.env[key];
      }
    }
    const { port } = imds.address() as AddressInfo;
    process.env.AZURE_POD_IDENTITY_AUTHORITY_HOST = `http://127.0.0.1:${port}`;
    requests.length = 0;
  });

  afterAll(async () => {
    process.env = savedEnv;
    imds.closeAllConnections();
    await new Promise((resolve) => imds.close(resolve));
  });

  async function authenticateAzure() {
    const auth = jest.fn(async (_body: unknown) => ({ token: 't-fake' }));
    await authenticate(
      { auth } as unknown as Parameters<typeof authenticate>[0],
      configFromEnv({ accessType: 'azure_ad', accessId: 'p-test', cloudId: '', token: '' }),
    );
    return auth.mock.calls[0][0];
  }

  function tokenRequest(): URL {
    const found = requests.find((url) => url.searchParams.has('resource'));
    if (!found) {
      throw new Error('no token request reached the mock managed-identity endpoint');
    }
    return found;
  }

  it('sends the managed-identity token as cloud-id, using the default identity', async () => {
    const body = await authenticateAzure();

    expect(body).toMatchObject({
      'access-type': 'azure_ad',
      'cloud-id': Buffer.from(FAKE_AZURE_TOKEN).toString('base64'),
    });
    expect(tokenRequest().searchParams.has('client_id')).toBe(false);
  });

  it('selects the user-assigned identity named by AZURE_CLIENT_ID', async () => {
    process.env.AZURE_CLIENT_ID = '00000000-0000-0000-0000-000000000001';

    await authenticateAzure();

    expect(tokenRequest().searchParams.get('client_id')).toBe(process.env.AZURE_CLIENT_ID);
  });
});
