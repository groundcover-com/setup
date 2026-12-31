import assert from 'node:assert/strict';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.ts';
import { TEST_CONSOLE } from './shared.ts';

test("uses groundcover's console, and another one only with all of its settings", () => {
  const { consoleUrl, signInUrl, audience } = loadConfig({});
  assert.deepEqual(
    [consoleUrl, signInUrl, audience],
    ['https://console.groundcover.com', 'https://auth.groundcover.com', 'https://groundcover-console'],
  );
  assert.equal(loadConfig(TEST_CONSOLE).audience, TEST_CONSOLE.GROUNDCOVER_SIGN_IN_AUDIENCE);

  const { GROUNDCOVER_CONSOLE_URL } = TEST_CONSOLE;
  assert.throws(() => loadConfig({ GROUNDCOVER_CONSOLE_URL }), /SIGN_IN_URL and .*SIGN_IN_CLIENT_ID and .*SIGN_IN_AUDIENCE/);
});

test('each console has its own saved session', () => {
  const urls = [TEST_CONSOLE.GROUNDCOVER_CONSOLE_URL, 'https://other.example.com', 'https://console.invalid:8443'];
  const files = urls.map((url) => loadConfig({ ...TEST_CONSOLE, GROUNDCOVER_CONSOLE_URL: url }).sessionFile);
  assert.equal(new Set(files).size, 3);
});

test('never keeps the session in the current folder', () => {
  const folder = (XDG_CONFIG_HOME?: string) => dirname(dirname(loadConfig({ ...TEST_CONSOLE, XDG_CONFIG_HOME }).sessionFile));
  assert.equal(folder('/settings'), '/settings');
  for (const relative of [undefined, '', '~/.config', '.config']) assert.equal(folder(relative), join(homedir(), '.config'));
});

test('refuses an address that others on the network could read, without printing its password', () => {
  for (const url of ['http://user:password@console.example.com', 'user:password@console.example.com']) {
    assert.throws(
      () => loadConfig({ ...TEST_CONSOLE, GROUNDCOVER_CONSOLE_URL: url }),
      ({ message }: Error) => /GROUNDCOVER_CONSOLE_URL.*https/.test(message) && !message.includes('password'),
    );
  }
  const GROUNDCOVER_CONSOLE_URL = 'http://127.0.0.1:18080';
  assert.equal(loadConfig({ ...TEST_CONSOLE, GROUNDCOVER_CONSOLE_URL }).consoleUrl, GROUNDCOVER_CONSOLE_URL);
});

test("creates the role from groundcover's public template, unless another one is set", () => {
  assert.match(loadConfig(TEST_CONSOLE).awsTemplateUrl, /^https:\/\/groundcover-public-[^]*\/cloudformation\.yaml$/);
  const GROUNDCOVER_AWS_TEMPLATE_URL = 'https://templates.example.com/role.yaml';
  assert.equal(loadConfig({ ...TEST_CONSOLE, GROUNDCOVER_AWS_TEMPLATE_URL }).awsTemplateUrl, GROUNDCOVER_AWS_TEMPLATE_URL);
});
