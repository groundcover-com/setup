import assert from 'node:assert/strict';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { createServer, type OutgoingHttpHeaders } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import type { TestContext } from 'node:test';
import timers from 'node:timers/promises';
import type { Config } from '../src/config.ts';
import type { Terminal } from '../src/person.ts';
import type { Result, Stop } from '../src/result.ts';
import { temporaryFolder } from './shared.ts';

// The waits between two checks take no time. Deadlines still count.
timers.setTimeout = timers.setImmediate as typeof timers.setTimeout;
syncBuiltinESMExports();

/** `body` can be a function when the answer changes between requests. A text is sent as it is, not as JSON. */
export type Answer = { status?: number; headers?: OutgoingHttpHeaders; body?: unknown | (() => unknown) };
export type AwsAnswer = { stdout?: unknown; stderr?: string };
/** Several answers are given in turn, and the last one repeats. */
export type AwsAnswers = AwsAnswer | AwsAnswer[];

const EMAIL = 'new-user@example.com';
export const WORKSPACE = {
  id: '00000000-0000-4000-8000-000000000001',
  name: 'acme',
  orgName: EMAIL,
  role: 'admin',
};
/** A workspace that the person was invited to. */
export const INVITED = { ...WORKSPACE, orgName: 'owner@example.com' };
export const BACKEND = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'prod',
  workspaceId: WORKSPACE.id,
  frontendId: WORKSPACE.id,
  externalId: 'a'.repeat(32),
  region: 'us-east-1',
  cloudProvider: 'aws',
  status: 'pending',
};
export const ROLE_ARN = 'arn:aws:iam::111122223333:role/groundcover-managed';
/** The backend after an earlier run gave groundcover access. */
export const CONNECTED = { ...BACKEND, roleArn: ROLE_ARN };
const TEMPLATE_URL = 'https://templates.example.com/role.yaml';
/** The options for a new setup. */
export const NEW = { workspace: 'acme', backend: 'prod', cloud: 'aws', region: 'us-east-1' };

const BACKEND_URL = `/api/v1/backends/${BACKEND.id}`;
export const CREATE_WORKSPACE = 'POST /api/v1/workspaces';
export const CREATE_BACKEND = 'POST /api/v1/backends/init';
export const CREATE_ROLE = `POST ${BACKEND_URL}/cloudformation`;
export const SAVE_ROLE = `PUT ${BACKEND_URL}/role-arn`;
export const CHECK = `POST ${BACKEND_URL}/validate`;
export const PROVISION = `POST ${BACKEND_URL}/provision`;
export const CHECK_RESULT = `GET ${BACKEND_URL}/cloud-status`;

export const START_SIGN_IN = 'POST /oauth/device/code';
export const FINISH_SIGN_IN = 'POST /oauth/token';
export const START_SESSION = 'POST /auth/cli/session';
export const END_SESSION = 'POST /auth/logout';
export const DEVICE_CODE = {
  body: {
    device_code: 'device',
    user_code: 'ABCD-1234',
    verification_uri: 'https://sign-in.example.com/activate',
    expires_in: 600,
    interval: 1,
  },
};

const NO_ROLE = { stderr: 'An error occurred (NoSuchEntity) when calling the GetRole operation' };
/** A role that the account has from before, like the one in groundcover's template. */
export function role(externalId = BACKEND.externalId): AwsAnswer {
  const Statement = [{ Effect: 'Allow', Condition: { StringEquals: { 'sts:ExternalId': externalId } } }];
  return { stdout: { Role: { Arn: ROLE_ARN, AssumeRolePolicyDocument: { Statement } } } };
}
export const NO_STACK = { stderr: 'Stack with id groundcover-prod does not exist' };
export function stack(status: string, externalId = BACKEND.externalId): AwsAnswer {
  return {
    stdout: {
      Stacks: [
        {
          StackStatus: status,
          Parameters: [{ ParameterKey: 'ExternalId', ParameterValue: externalId }],
          Outputs: [{ OutputKey: 'RoleArn', OutputValue: ROLE_ARN }],
        },
      ],
    },
  };
}

export type Check = { is_ready: boolean; error?: string; is_running?: boolean };

/** What the console says about the checks of the role. */
export function checked(last_update: string, { is_ready, error = '', is_running = false }: Check): Answer {
  const items = [{ name: 'aws_validate_s3_bucket_creation', timestamp: '', is_ready, error }];
  return { body: { last_update, validations: { is_running, is_ready, items } } };
}

type Given = {
  /** `WORKSPACE` when there are backends. */
  workspaces?: object[];
  backends?: Record<string, unknown>[];
  /** What the checks of the role say, once they ran. */
  check?: Check;
  /** Replaces answers of the console and the sign-in. */
  answers?: Record<string, Answer>;
  aws?: Record<string, AwsAnswers>;
};

/**
 * A signed-in config with a console and an `aws` that remember what was created, and record what they got.
 * Like the real one when it asks for a code, `aws` hangs while its input is open.
 */
export async function fakes(t: TestContext, given: Given = {}) {
  const directory = await temporaryFolder(t);
  const workspaces = [...(given.workspaces ?? (given.backends ? [WORKSPACE] : []))];
  const backends = [...(given.backends ?? [])];
  let checks = 0;

  function change(changes: object) {
    backends[0] = { ...backends[0], ...changes };
    return backends[0];
  }
  const routes: Record<string, Answer> = {
    'GET /me': { body: () => ({ id: 'user', email: EMAIL, workspaces }) },
    [CREATE_WORKSPACE]: { body: () => workspaces[workspaces.push(WORKSPACE) - 1] },
    'GET /api/v1/backends': { body: () => ({ backends, total: backends.length }) },
    [CREATE_BACKEND]: { body: () => backends[backends.push(BACKEND) - 1] },
    [CREATE_ROLE]: {
      body: {
        stackName: 'groundcover-prod',
        templateUrl: TEMPLATE_URL,
        cloudFormationUrl: 'https://console.aws.example.com/stack',
      },
    },
    [SAVE_ROLE]: { body: () => change({ roleArn: ROLE_ARN }) },
    [CHECK]: { body: () => ({ checks: ++checks }) },
    // A new backend has no results yet.
    [CHECK_RESULT]: { body: () => (checks > 0 ? checked(String(checks), given.check ?? { is_ready: true }).body : {}) },
    [FINISH_SIGN_IN]: { body: { access_token: 'token', expires_in: 60 } },
    [START_SESSION]: { status: 204, headers: { 'set-cookie': 'session=new; Path=/; Max-Age=60; HttpOnly' } },
    [END_SESSION]: { status: 303, headers: { location: 'https://console.example.com' } },
    [PROVISION]: { body: () => change({ status: 'provisioning' }) },
    ...given.answers,
  };

  const requests: string[] = [];
  const sent: Record<string, unknown> = {};
  /** The credentials that each route got last. */
  const credentials: Record<string, { cookie?: string; authorization?: string }> = {};
  const server = createServer(async (incoming, outgoing) => {
    const route = `${incoming.method} ${incoming.url?.split('?')[0]}`;
    requests.push(route);
    const { cookie, authorization } = incoming.headers;
    credentials[route] = { ...(cookie && { cookie }), ...(authorization && { authorization }) };
    let received = '';
    for await (const chunk of incoming) received += chunk;
    sent[route] = received.startsWith('{') ? JSON.parse(received) : Object.fromEntries(new URLSearchParams(received));
    const { status = 200, headers, body } = routes[route] ?? { status: 404, body: { message: `no answer for ${route}` } };
    const content = typeof body === 'function' ? body() : body;
    outgoing
      .writeHead(status, { 'content-type': 'application/json', ...headers })
      .end(typeof content === 'string' ? content : JSON.stringify(content));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const aws = {
    'get-caller-identity': { stdout: { Account: '111122223333' } },
    'get-role': NO_ROLE,
    'describe-stacks': [NO_STACK, stack('CREATE_COMPLETE')],
    'create-stack': {},
    ...given.aws,
  };
  const awsLog = join(directory, 'aws.log');
  await writeFile(awsLog, '');
  await symlink(join(import.meta.dirname, 'aws'), join(directory, 'aws'));
  await writeFile(
    join(directory, 'aws.cjs'),
    `const args = process.argv.slice(2);
const fs = require('node:fs');
fs.readFileSync(0);
const calls = fs.readFileSync(${JSON.stringify(awsLog)}, 'utf8').split('\\n').filter(Boolean);
const earlier = calls.filter((call) => JSON.parse(call)[1] === args[1]).length;
fs.appendFileSync(${JSON.stringify(awsLog)}, JSON.stringify(args) + '\\n');
const answers = [${JSON.stringify(aws)}[args[1]] ?? { stderr: 'no answer for ' + args[1] }].flat();
const answer = answers[earlier] ?? answers.at(-1);
if (answer.stderr) { console.error(answer.stderr); process.exit(255); }
console.log(JSON.stringify(answer.stdout ?? {}));
`,
  );

  const config: Config = {
    consoleUrl: url,
    signInUrl: url,
    clientId: 'cli',
    audience: 'https://audience.example.com',
    sessionFile: join(directory, 'session.json'),
    awsTemplateUrl: TEMPLATE_URL,
    env: { PATH: directory, NODE: process.execPath },
  };
  await writeFile(config.sessionFile, JSON.stringify({ cookie: 'session=saved' }));

  /** The requests that change something. */
  const changes = () => requests.filter((request) => !/^GET|\/oauth\/|\/auth\//.test(request));
  const awsArgs = async () =>
    (await readFile(awsLog, 'utf8')).split('\n').filter(Boolean).map((line) => JSON.parse(line) as string[]);
  const awsCalls = async () => (await awsArgs()).map(([, command]) => command);
  return { config, requests, changes, sent, credentials, awsArgs, awsCalls };
}

/** The result of a command that stops early. */
export async function stopped(run: Promise<unknown>): Promise<Result> {
  const error = await run.then(
    () => assert.fail('did not stop'),
    (stop: Stop) => stop,
  );
  if (!error.result) throw error;
  return error.result;
}

/** A terminal where a person answers each question once it shows. Without `answers`, nobody is there. */
export function terminal(answers?: [question: RegExp, answer: string][]) {
  const isTTY = answers !== undefined;
  const input = Object.assign(new PassThrough(), { isTTY });
  const output = Object.assign(new PassThrough({ encoding: 'utf8' }), { isTTY });
  const left = [...(answers ?? [])];
  let shown = '';
  let unanswered = '';
  output.on('data', (text: string) => {
    shown += text;
    unanswered += text;
    if (!left[0]?.[0].test(unanswered)) return;
    unanswered = '';
    const [, answer] = left.shift()!;
    setImmediate(() => input.write(answer));
  });
  return { input, output, shown: () => shown } satisfies Terminal & { shown: () => string };
}
