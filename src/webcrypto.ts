import { webcrypto } from 'node:crypto';

// Node 18 does not expose `globalThis.crypto`, which @azure/identity (loaded by
// akeyless-cloud-id) needs for azure_ad authentication. Import this module
// before akeyless-cloud-id. Newer Node versions already define the global.
const globals = globalThis as { crypto?: unknown };
globals.crypto ??= webcrypto;
