import assert from 'node:assert/strict';
import { test } from 'node:test';
import { call, waitForConsole } from '../src/console.ts';
import { stopped } from './fakes.ts';

const OPTIONS = { deadline: Infinity, everySeconds: 0.001 };

/** A console that answers with these HTTP statuses in turn, and then with 200. */
function answering(...statuses: number[]) {
  return async () => {
    const status = statuses.shift() ?? 200;
    if (status === 0) throw new TypeError('fetch failed');
    return call(Promise.resolve({ data: status, response: new Response(null, { status }) }));
  };
}

test('a few failed reads in a row do not end the wait', async () => {
  const read = answering(502, 0, 503, 500);
  assert.equal(await waitForConsole(read, () => true, OPTIONS), 200);
});

test('a console that stays away ends the wait as running, because the work goes on', async () => {
  const result = await stopped(waitForConsole(answering(...Array(9).fill(502)), () => true, OPTIONS));
  assert.equal(result.status, 'running');
  assert.match(result.next!, /same command again/);
});

test('a refusal ends the wait at once', async () => {
  assert.equal((await stopped(waitForConsole(answering(403), () => true, OPTIONS))).status, 'failed');
});
