import * as akeylessCloudId from 'akeyless-cloud-id';
import { authenticate } from './auth';
import { configFromEnv } from './config';
import type { AccessType, AkeylessConfigInput } from './types';

jest.mock('akeyless-cloud-id', () => ({ getCloudId: jest.fn() }));

const getCloudId = jest.mocked(akeylessCloudId.getCloudId);

const CLOUD_TYPES: AccessType[] = ['aws_iam', 'azure_ad', 'gcp'];

function setup(accessType: AccessType, extra: AkeylessConfigInput = {}) {
  const auth = jest.fn(async (_body: unknown) => ({ token: 't-fake' }));
  const api = { auth } as unknown as Parameters<typeof authenticate>[0];
  const config = configFromEnv({
    accessType,
    accessId: 'p-test',
    cloudId: '',
    token: '',
    ...extra,
  });
  return { auth, run: () => authenticate(api, config) };
}

describe.each(CLOUD_TYPES)('authenticate: %s cloud ID', (accessType) => {
  beforeEach(() => getCloudId.mockReset());

  it('sends the trimmed cloud ID from akeyless-cloud-id to auth', async () => {
    getCloudId.mockResolvedValue('  fake-cloud-id\n');
    const { auth, run } = setup(accessType);

    await expect(run()).resolves.toMatchObject({ token: 't-fake' });

    expect(getCloudId).toHaveBeenCalledWith(accessType, '');
    expect(auth).toHaveBeenCalledTimes(1);
    expect(auth.mock.calls[0][0]).toMatchObject({
      'access-id': 'p-test',
      'access-type': accessType,
      'cloud-id': 'fake-cloud-id',
    });
  });

  it.each(['', '   '])('fails without calling auth on an empty cloud ID (%j)', async (empty) => {
    getCloudId.mockResolvedValue(empty);
    const { auth, run } = setup(accessType);

    await expect(run()).rejects.toThrow(
      `akeyless-cloud-id returned an empty cloud ID for provider "${accessType}".`,
    );
    expect(auth).not.toHaveBeenCalled();
  });

  it('propagates a rejection without calling auth', async () => {
    const failure = new Error('metadata unreachable');
    getCloudId.mockRejectedValue(failure);
    const { auth, run } = setup(accessType);

    await expect(run()).rejects.toBe(failure);
    expect(auth).not.toHaveBeenCalled();
  });

  it('wraps a non-Error rejection in an Error', async () => {
    getCloudId.mockRejectedValue('plain string failure');
    const { auth, run } = setup(accessType);

    await expect(run()).rejects.toThrow(new Error('plain string failure'));
    expect(auth).not.toHaveBeenCalled();
  });

  it('uses an explicit AKEYLESS_CLOUD_ID and skips akeyless-cloud-id', async () => {
    const { auth, run } = setup(accessType, { cloudId: ' explicit-id ' });

    await run();

    expect(getCloudId).not.toHaveBeenCalled();
    expect(auth.mock.calls[0][0]).toMatchObject({ 'cloud-id': 'explicit-id' });
  });
});
