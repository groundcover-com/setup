import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, type TestContext } from 'node:test';
import { temporaryFolder, TEST_CONSOLE } from './shared.ts';

/** Runs the setup and returns what a proxy got from it, and what it printed. `PROXY` in a value is its address. */
async function setupBehindProxy(t: TestContext, given: Record<string, string>) {
  const received: string[] = [];
  const proxy = createServer((request, answer) => {
    received.push(request.url!);
    answer.writeHead(502).end();
  });
  proxy.on('connect', (request, socket) => {
    received.push(request.url!);
    socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n');
  });
  await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  t.after(() => proxy.close());

  const address = `127.0.0.1:${(proxy.address() as AddressInfo).port}`;
  const env: NodeJS.ProcessEnv = { XDG_CONFIG_HOME: await temporaryFolder(t) };
  for (const [name, value] of Object.entries(given)) env[name] = value.replace('PROXY', address);
  const printed = await new Promise<string>((resolve) => {
    execFile(process.execPath, ['src/cli.ts'], { env }, (_error, stdout, stderr) => resolve(stderr + stdout));
  });
  return { received, printed };
}

for (const [name, value] of [
  ['HTTPS_PROXY', 'http://PROXY'],
  ['https_proxy', 'http://PROXY'],
  ['HTTPS_PROXY', 'PROXY'],
] as const) {
  test(`goes through the proxy from ${name}=${value.toLowerCase()}`, async (t) => {
    const { received, printed } = await setupBehindProxy(t, { ...TEST_CONSOLE, [name]: value });
    assert.deepEqual(received, ['sign-in.invalid:443']);
    assert.match(printed, new RegExp(`proxy from ${name}`));
  });
}

test('goes directly to an address in NO_PROXY', async (t) => {
  const { received } = await setupBehindProxy(t, { ...TEST_CONSOLE, HTTPS_PROXY: 'http://PROXY', NO_PROXY: '.invalid' });
  assert.deepEqual(received, []);
});

test('sends nothing through the proxy for a console on this machine', async (t) => {
  const { received } = await setupBehindProxy(t, {
    ...TEST_CONSOLE,
    GROUNDCOVER_CONSOLE_URL: 'http://127.0.0.1:65534',
    GROUNDCOVER_SIGN_IN_URL: 'http://127.0.0.1:65534',
    HTTPS_PROXY: 'http://PROXY',
  });
  assert.deepEqual(received, []);
});

test('ignores HTTP_PROXY, like npm and aws do for HTTPS', async (t) => {
  const { received } = await setupBehindProxy(t, { ...TEST_CONSOLE, HTTP_PROXY: 'http://PROXY' });
  assert.deepEqual(received, []);
});
