import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { clean, EXIT_CODE, format, type Result } from '../src/result.ts';
import { TEST_CONSOLE } from './shared.ts';

const RESULT: Result = { status: 'running', message: 'Working.', next: 'Run it again.' };

function cli(...args: string[]) {
  return spawnSync(process.execPath, ['src/cli.ts', ...args], {
    encoding: 'utf8',
    // Without a config folder, nobody is signed in.
    env: { ...process.env, ...TEST_CONSOLE, XDG_CONFIG_HOME: '/nonexistent' },
  });
}

test('prints plain text, or JSON for a script', () => {
  assert.equal(format(RESULT, { json: false }), 'Working.\n\nRun it again.\n');
  assert.deepEqual(JSON.parse(format(RESULT, { json: true })), RESULT);
});

test('the exit codes stay as the help says', () => {
  assert.deepEqual(EXIT_CODE, { done: 0, started: 0, failed: 1, needs_person: 3, running: 4 });
});

test('a command ends with the exit code of its result, and --json prints only the result', () => {
  const { status, stdout } = cli('status', '--json');
  assert.equal(status, 3);
  assert.equal(JSON.parse(stdout).status, 'needs_person');
});

test('text from outside cannot fake a line or change the terminal', () => {
  const name = 'acme\n\nApproved\r\u001b[2K\u2028already\u202e';
  assert.deepEqual(clean({ items: [{ name, count: 1 }] }), { items: [{ name: 'acme Approved [2K already ', count: 1 }] });
  assert.equal(clean(undefined), undefined);
});

test('refuses a wrong command or option', () => {
  for (const args of [['install'], ['status', 'aws'], ['--agent', 'claude'], ['--follow'], ['status', '--auto-approve']]) {
    const { status, stderr } = cli(...args);
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, /--help/);
  }
  assert.match(cli('install').stderr, /run it without a command/);
  assert.match(cli('--wait', 'soon').stderr, /number of seconds/);
});

test('refuses an empty value, which could otherwise start the build of the only backend', () => {
  for (const args of [['--backend', '', '--auto-approve'], ['--workspace='], ['status', '--backend', '']]) {
    const { status, stderr } = cli(...args);
    assert.equal(status, 2, args.join(' '));
    assert.match(stderr, /--(backend|workspace) is empty/);
  }
});

test('--help says how an agent uses it', () => {
  const { status, stdout } = cli('--help');
  assert.equal(status, 0);
  assert.match(stdout, /same command again/);
});
