import assert from 'node:assert/strict';
import { chmod, open, readdir, readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { logout } from '../src/commands/logout.ts';
import { status } from '../src/commands/status.ts';
import { isUnreachable, type Stop, SUPPORT } from '../src/result.ts';
import { finishLogin, pendingLogin, sessionCookie, startLogin } from '../src/session.ts';
import { DEVICE_CODE, END_SESSION, fakes, FINISH_SIGN_IN, START_SESSION, START_SIGN_IN } from './fakes.ts';

test('a second run finishes the sign-in of the first one, and keeps only the console session', async (t) => {
  const { config, credentials, sent } = await fakes(t, { answers: { [START_SIGN_IN]: DEVICE_CODE } });
  await chmod(dirname(config.sessionFile), 0o755);

  const first = await startLogin(config);
  assert.deepEqual(sent[START_SIGN_IN], { client_id: 'cli', audience: config.audience, scope: 'openid profile email' });
  const second = await pendingLogin(config);
  assert.deepEqual(second, first);

  assert.equal(await finishLogin(config, second!), true);
  assert.deepEqual(credentials[START_SESSION], { authorization: 'Bearer token' });
  assert.equal(await sessionCookie(config), 'session=new');
  assert.doesNotMatch(await readFile(config.sessionFile, 'utf8'), /token/);
  assert.equal((await stat(config.sessionFile)).mode & 0o777, 0o600);
  assert.equal((await stat(dirname(config.sessionFile))).mode & 0o777, 0o700);
});

test('ignores a sign-in that another user of the machine put there', async (t) => {
  const { config } = await fakes(t, { answers: { [START_SIGN_IN]: DEVICE_CODE } });
  await startLogin(config);
  assert.ok(await pendingLogin(config));

  t.mock.method(process as Required<NodeJS.Process>, 'getuid', () => 12345);
  assert.equal(await pendingLogin(config), undefined);
});

test('never writes the session into a file that was there before', async (t) => {
  const { config } = await fakes(t, { answers: { [START_SIGN_IN]: DEVICE_CODE } });
  const planted = await open(config.sessionFile, 'r+');
  t.after(() => planted.close());
  await startLogin(config);
  assert.doesNotMatch(await planted.readFile('utf8'), /device/);
  assert.deepEqual((await readdir(dirname(config.sessionFile))).filter((name) => name.startsWith('session')), ['session.json']);
});

test("takes a company proxy's own page for no answer, and keeps the sign-in that the person can still approve", async (t) => {
  const page = { body: '<html>Blocked</html>' };
  const { config } = await fakes(t, { answers: { [START_SIGN_IN]: page, 'GET /me': page } });
  await assert.rejects(startLogin(config), isUnreachable);
  await assert.rejects(status(config, {}), isUnreachable);

  const waiting = await fakes(t, { answers: { [START_SIGN_IN]: DEVICE_CODE, [FINISH_SIGN_IN]: page } });
  const pending = await startLogin(waiting.config);
  for (const status of [200, 502]) {
    Object.assign(page, { status });
    await assert.rejects(finishLogin(waiting.config, pending), isUnreachable);
    assert.deepEqual(await pendingLogin(waiting.config), pending);
  }
});

test('says where to get help when the sign-in does not start', async (t) => {
  const refused = { status: 400, body: { error: 'invalid_request', error_description: 'Client is not authorized' } };
  const { config } = await fakes(t, { answers: { [START_SIGN_IN]: refused } });
  await assert.rejects(startLogin(config), ({ result }: Stop) => {
    assert.match(result.message, /did not start: Client is not authorized/);
    assert.equal(result.next, SUPPORT);
    return true;
  });
});

test('keeps waiting while the person has not approved', async (t) => {
  const { config } = await fakes(t, {
    answers: {
      [START_SIGN_IN]: DEVICE_CODE,
      [FINISH_SIGN_IN]: { status: 403, body: { error: 'authorization_pending' } },
    },
  });
  assert.equal(await finishLogin(config, await startLogin(config)), false);
});

test('a limit or an outage of the sign-in service does not end a sign-in that the person can still approve', async (t) => {
  const answer = { status: 429, body: { error: 'too_many_requests' } };
  const { config } = await fakes(t, { answers: { [START_SIGN_IN]: DEVICE_CODE, [FINISH_SIGN_IN]: answer } });
  const pending = await startLogin(config);
  for (const status of [429, 500, 503]) {
    answer.status = status;
    assert.equal(await finishLogin(config, pending), false);
    assert.deepEqual(await pendingLogin(config), pending);
  }
});

test('says why the console refused the sign-in, and the next run starts a new one', async (t) => {
  const { config } = await fakes(t, {
    answers: {
      [START_SIGN_IN]: DEVICE_CODE,
      [START_SESSION]: { status: 403, body: { code: 'FORBIDDEN', message: 'Verify your email address.' } },
    },
  });
  await assert.rejects(finishLogin(config, await startLogin(config)), /refused.*Verify your email address/);
  assert.equal(await sessionCookie(config), undefined);
  assert.equal(await pendingLogin(config), undefined);
});

test('of two runs that wait for the same person, the second uses the sign-in of the first', async (t) => {
  let asked = 0;
  const { config } = await fakes(t, {
    answers: {
      [START_SIGN_IN]: DEVICE_CODE,
      [FINISH_SIGN_IN]: {
        get status() {
          return ++asked === 1 ? 200 : 403;
        },
        body: () => (asked === 1 ? { access_token: 'token' } : { error: 'invalid_grant' }),
      },
    },
  });
  const pending = await startLogin(config);
  // The second gets its answer while the first is still signing in.
  assert.deepEqual(await Promise.all([finishLogin(config, pending), finishLogin(config, pending)]), [true, true]);
  assert.equal(await sessionCookie(config), 'session=new');
});

test('logout works on a second run when the console could not end the session on the first', async (t) => {
  const answer = { status: 500 };
  const { config, credentials } = await fakes(t, { answers: { [END_SESSION]: answer } });
  const first = await logout(config);
  assert.equal(first.status, 'failed');
  assert.match(first.message, /still signed in/);

  answer.status = 303;
  assert.equal((await logout(config)).status, 'done');
  assert.deepEqual(credentials[END_SESSION], { cookie: 'session=saved' });
  assert.equal(await sessionCookie(config), undefined);
});
