import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requireApproval } from '../src/person.ts';
import { Stop } from '../src/result.ts';
import { terminal } from './fakes.ts';

const PREVIEW = 'Creates  a role';
const ACCOUNT = { approved: '--account 111122223333' };

function needsPerson(error: unknown) {
  return error instanceof Stop && error.result.status === 'needs_person';
}

test('stops without asking when there is no terminal, even when "y" is piped in', async () => {
  const pipe = terminal();
  pipe.input.end('y\n');
  await assert.rejects(requireApproval(PREVIEW, ACCOUNT, pipe), needsPerson);
  assert.equal(pipe.shown(), '');
});

test('--auto-approve shows the preview and continues without asking', async () => {
  const agent = terminal();
  await requireApproval(PREVIEW, { ...ACCOUNT, autoApprove: true }, agent);
  assert.match(agent.shown(), /Creates {2}a role/);
  assert.doesNotMatch(agent.shown(), /y\/N/);
});

test('treats anything but a yes as no', async () => {
  for (const answer of ['n\n', '\n', 'sure\n']) {
    await assert.rejects(requireApproval(PREVIEW, ACCOUNT, terminal([[/\(y\/N\) $/, answer]])), needsPerson, answer);
  }
});

test('treats a closed terminal as no', async () => {
  const person = terminal([]);
  person.input.end();
  await assert.rejects(requireApproval(PREVIEW, ACCOUNT, person), needsPerson);
});
