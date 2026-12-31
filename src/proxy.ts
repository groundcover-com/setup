import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import type { Config } from './config.ts';
import { progress } from './result.ts';

const VARIABLES = ['https_proxy', 'HTTPS_PROXY'];

/** Some company networks require a proxy. `npx` and `aws` use it by themselves, but Node's `fetch` doesn't. */
export function useProxy({ env }: Pick<Config, 'env'>): void {
  const variable = VARIABLES.find((name) => env[name]);
  if (!variable) return;
  const address = env[variable]!;
  const proxy = address.includes('://') ? address : `http://${address}`;
  // This also reads NO_PROXY. Only a console on this machine has an http address, and its session must not leave it.
  setGlobalDispatcher(new EnvHttpProxyAgent({ httpProxy: '', httpsProxy: proxy }));
  // Not the address, because it can hold a password.
  progress(`Using the proxy from ${variable}.`);
}
