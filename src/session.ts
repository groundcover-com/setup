import { randomUUID } from 'node:crypto';
import { chmod, mkdir, open, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import createClient from 'openapi-fetch';
import type { Config } from './config.ts';
import type { paths } from './console-api.ts';
import { clean, setupCommand, Stop, SUPPORT } from './result.ts';
import { waitUntil } from './wait.ts';

type SavedSession = { cookie?: string; pending?: PendingLogin };

export type PendingLogin = {
  deviceCode: string;
  userCode: string;
  url: string;
  expiresAt: number;
  everySeconds: number;
};

const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

export async function sessionCookie(config: Config): Promise<string | undefined> {
  return (await readSession(config)).cookie;
}

export function notSignedIn(): Stop {
  return new Stop({
    status: 'needs_person',
    message: 'You are not signed in, or the sign-in has ended.',
    next: `Sign in with: ${setupCommand()}`,
  });
}

/** The sign-in that an earlier run started and the person can still approve. */
export async function pendingLogin(config: Config): Promise<PendingLogin | undefined> {
  const { pending } = await readSession(config);
  return pending && pending.expiresAt > Date.now() ? pending : undefined;
}

export async function startLogin(config: Config): Promise<PendingLogin> {
  const answer = await post(config, '/oauth/device/code', {
    client_id: config.clientId,
    audience: config.audience,
    scope: 'openid profile email',
  });
  if (!answer.ok) {
    throw new Stop({ status: 'failed', message: `Sign-in did not start: ${errorText(answer.body)}`, next: SUPPORT });
  }
  const pending: PendingLogin = {
    deviceCode: String(answer.body.device_code),
    userCode: String(answer.body.user_code),
    url: String(answer.body.verification_uri_complete ?? answer.body.verification_uri),
    expiresAt: Date.now() + Number(answer.body.expires_in) * 1000,
    everySeconds: Number(answer.body.interval ?? 5),
  };
  await writeSession(config, { pending });
  return pending;
}

/** Asks once whether the person approved the login. Starts a console session and returns true if so. */
export async function finishLogin(config: Config, pending: PendingLogin): Promise<boolean> {
  const answer = await post(config, '/oauth/token', {
    grant_type: DEVICE_CODE_GRANT,
    device_code: pending.deviceCode,
    client_id: config.clientId,
  });
  if (answer.body.error === 'authorization_pending' || answer.body.error === 'slow_down') return false;
  // A limit or an outage passes, and the person can still approve.
  if (answer.status === 429 || answer.status >= 500) return false;
  if (!answer.ok) {
    // Another run that waited for the same approval may have used the code, and may still be signing in.
    const seconds = answer.body.error === 'invalid_grant' ? 10 : 0;
    const deadline = Date.now() + seconds * 1000;
    if (await waitUntil(() => sessionCookie(config), Boolean, { deadline, everySeconds: 1 })) return true;
  }
  // The code works only once, so whatever fails from here on needs a new sign-in.
  await clearSession(config);
  if (answer.ok) {
    const cookie = await startSession(config, String(answer.body.access_token));
    await writeSession(config, { cookie });
    return true;
  }
  throw new Stop({
    status: 'failed',
    message: `Sign-in failed: ${errorText(answer.body)}`,
    next: 'Run the same command again to get a new link.',
  });
}

/** Exchanges the sign-in's token for the same session cookie that a browser gets. */
async function startSession(config: Config, accessToken: string): Promise<string> {
  const api = createClient<paths>({ baseUrl: config.consoleUrl });
  const { error, response } = await api.POST('/auth/cli/session', {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!response.ok) {
    throw new Stop({
      status: 'failed',
      message: `groundcover's console refused the sign-in: ${clean(error)?.message ?? clean(response.statusText)}`,
      next: 'Run the same command again to get a new link.',
    });
  }
  return response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).join('; ');
}

/** Returns whether the console ended the session. A copy of the cookie works until then. */
export async function endSession(config: Config, cookie: string): Promise<boolean> {
  try {
    const api = createClient<paths>({ baseUrl: config.consoleUrl });
    const { response } = await api.POST('/auth/logout', { headers: { cookie }, redirect: 'manual' });
    return response.status === 303;
  } catch {
    return false;
  }
}

export async function clearSession(config: Config): Promise<void> {
  await rm(config.sessionFile, { force: true });
}

async function readSession(config: Config): Promise<SavedSession> {
  try {
    const file = await open(config.sessionFile);
    try {
      // In a shared folder, someone else could put their own sign-in here, and this person would approve it for them.
      if ((await file.stat()).uid !== (process.getuid?.() ?? 0)) return {};
      return JSON.parse(await file.readFile('utf8')) as SavedSession;
    } finally {
      await file.close();
    }
  } catch {
    return {};
  }
}

async function writeSession(config: Config, session: SavedSession): Promise<void> {
  const folder = dirname(config.sessionFile);
  await mkdir(folder, { recursive: true });
  // Also when the folder was there before.
  await chmod(folder, 0o700);
  // Never writes into a file that exists, because someone else could have made it.
  const file = `${config.sessionFile}.${randomUUID()}`;
  await writeFile(file, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
  await rename(file, config.sessionFile);
}

async function post(config: Config, path: string, form: Record<string, string>) {
  const response = await fetch(config.signInUrl + path, { method: 'POST', body: new URLSearchParams(form) });
  // An answer that isn't JSON came from something else, such as a gateway or a company proxy, so this throws.
  return { ok: response.ok, status: response.status, body: clean((await response.json()) as Record<string, unknown>) };
}

function errorText(body: Record<string, unknown>): string {
  return String(body.error_description ?? body.error ?? 'no reason given');
}
