import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { test } from 'node:test';
import { status } from '../src/commands/status.ts';
import { BACKEND, CHECK_RESULT, checked, CONNECTED, fakes, stopped, WORKSPACE } from './fakes.ts';

for (const [name, expected, given, message, next] of [
  ['a new user', 'needs_person', {}, /new-user@example\.com[^]*no workspace/i, /Continue with: node /],
  ['a workspace', 'needs_person', { workspaces: [WORKSPACE] }, /acme[^]*no backend/i, /Continue with: node /],
  ['a new backend', 'needs_person', { backends: [BACKEND] }, /prod[^]*pending/, /Continue with: node /],
  [
    'a ready backend',
    'done',
    { backends: [{ ...CONNECTED, status: 'active' }] },
    /prod[^]*111122223333[^]*active/,
    /Two steps are left/,
  ],
  [
    'a failed backend',
    'failed',
    { backends: [{ ...CONNECTED, status: 'failed' }] },
    /prod[^]*failed/,
    /To try again: node /,
  ],
] as const) {
  test(`the status of ${name} changes nothing`, async (t) => {
    const { config, changes } = await fakes(t, given as Parameters<typeof fakes>[1]);
    const result = await status(config, {});
    assert.equal(result.status, expected);
    assert.match(result.message, message);
    assert.match(result.next!, next);
    assert.deepEqual(changes(), []);
  });
}

for (const [name, ended, expected, next] of [
  ['is ready', { status: 'active' }, 'done', /Two steps are left[^]* logout$/],
  ['fails', { status: 'failed', message: { error: 'No free Elastic IP' } }, 'failed', /person has to see[^]*billed/],
] as const) {
  test(`follows a build until it ${name}`, async (t) => {
    const steps = ['Creating the network', 'Creating the network', 'Creating the cluster'];
    let reads = 0;
    const building = { ...CONNECTED, status: 'provisioning' };
    const { config, changes } = await fakes(t, {
      workspaces: [WORKSPACE],
      answers: {
        'GET /api/v1/backends': {
          body: () => {
            const message = steps[reads++];
            return { backends: [message ? { ...building, message: { message } } : { ...CONNECTED, ...ended }] };
          },
        },
      },
    });
    const stderr = t.mock.method(process.stderr, 'write', () => true);

    const result = await status(config, { follow: true });

    const progress = stderr.mock.calls.map((call) => call.arguments[0]).join('');
    stderr.mock.restore();
    assert.equal(progress, '  Creating the network\n  Creating the cluster\n');
    assert.equal(result.status, expected);
    assert.match(result.message, 'message' in ended ? /failed: No free Elastic IP/ : /active/);
    assert.match(result.next!, next);
    assert.deepEqual(changes(), []);
  });
}

test('without --follow, shows a running build at once, with the link to the console', { timeout: 5000 }, async (t) => {
  const { config } = await fakes(t, {
    backends: [{ ...CONNECTED, status: 'provisioning', message: { message: 'Creating the network' } }],
  });
  const result = await status(config, {});
  assert.equal(result.status, 'running');
  assert.ok(result.message.includes(config.consoleUrl));
  assert.match(result.message, /provisioning: Creating the network/);
  assert.match(result.next!, /in 5 minutes.*--follow/);
});

test('--follow ends at once when there is no build to follow', async (t) => {
  const { config } = await fakes(t, { backends: [BACKEND] });
  const result = await status(config, { follow: true });
  assert.equal(result.status, 'needs_person');
  assert.match(result.next!, /Continue with/);
});

test('the status without a sign-in points to the setup', async (t) => {
  const { config, requests } = await fakes(t);
  await rm(config.sessionFile);
  assert.match((await stopped(status(config, {}))).next!, /Sign in with: node /);
  assert.deepEqual(requests, []);
});

test('says which workspaces there are when the name is wrong', async (t) => {
  const { config } = await fakes(t, { workspaces: [WORKSPACE] });
  await assert.rejects(status(config, { workspace: 'acne' }), /no workspace called acne[^]*acme/);

  const { config: empty } = await fakes(t);
  assert.match((await stopped(status(empty, { workspace: 'acme' }))).message, /called acme\.$/);
});

test('the command that it suggests finds the same backend', async (t) => {
  for (const [state, next] of [
    ['failed', /To try again: node .* --workspace acme --backend prod\n/],
    ['pending', /Continue with: node .* --workspace acme --backend prod$/],
  ] as const) {
    const { config } = await fakes(t, {
      backends: [{ ...CONNECTED, status: state }, { ...CONNECTED, id: 'other', name: 'staging' }],
    });
    assert.match((await status(config, { workspace: 'acme', backend: 'prod' })).next!, next);
  }
});

for (const [name, is_running, message] of [
  ['failed checks', false, /access[^]*s3 bucket creation: AccessDenied/],
  ['checks that still run', true, /pending: Starting aws validation$/],
] as const) {
  test(`shows ${name}`, async (t) => {
    const { config } = await fakes(t, {
      backends: [{ ...CONNECTED, message: { message: 'Starting aws validation' } }],
      answers: { [CHECK_RESULT]: checked('now', { is_running, is_ready: false, error: 'AccessDenied' }) },
    });
    assert.match((await status(config, {})).message, message);
  });
}
