import createClient, { type Client } from 'openapi-fetch';
import type { Config } from './config.ts';
import type { Backend, CloudProvider, CloudStatus, paths, User, Workspace } from './console-api.ts';
import { clean, isUnreachable, type Result, Stop, SUPPORT } from './result.ts';
import { clearSession, notSignedIn, sessionCookie } from './session.ts';
import { type WaitOptions, waitUntil } from './wait.ts';

export type Console = Client<paths>;
export type { Backend, CloudProvider, CloudStatus, User, Workspace };

export async function connectConsole(config: Config): Promise<Console> {
  const cookie = await sessionCookie(config);
  if (!cookie) throw notSignedIn();
  const api = createClient<paths>({
    baseUrl: config.consoleUrl,
    headers: { cookie },
  });
  // Otherwise the setup would keep using a session that has ended.
  api.use({
    onResponse: async ({ response }) => {
      if (response.status === 401) await clearSession(config);
    },
  });
  return api;
}

/** The console broke instead of refusing. */
class ConsoleError extends Stop {}

/** Unwraps a console response, or stops the command with the console's own message. */
export async function call<T>(
  request: Promise<{ data?: T; error?: unknown; response: Response }>,
): Promise<T> {
  const { data, error, response } = await request;
  if (response.ok) return clean(data) as T;
  if (response.status === 401) throw notSignedIn();
  const { message } = clean(error ?? {}) as { message?: string };
  const broke = response.status >= 500;
  const result: Result = {
    status: 'failed',
    message: `groundcover's console ${broke ? 'failed' : 'refused'}: ${message ?? clean(response.statusText)}`,
    next: broke ? `Run the same command again in a few minutes.\n${SUPPORT}` : undefined,
  };
  throw broke ? new ConsoleError(result) : new Stop(result);
}

/** Waits for something that the console does by itself. It goes on even when the console can't be asked. */
export async function waitForConsole<T>(
  read: () => Promise<T>,
  finished: (value: T) => boolean,
  options: WaitOptions,
): Promise<T> {
  const isAway = (error: unknown) => error instanceof ConsoleError || isUnreachable(error);
  try {
    return await waitUntil(read, finished, { ...options, canPass: isAway });
  } catch (error) {
    if (!isAway(error)) throw error;
    throw new Stop({
      status: 'running',
      message: `groundcover's console doesn't answer right now. What it already started goes on.`,
      next: 'Run the same command again in a few minutes.',
    });
  }
}

export async function listBackends(api: Console, workspace: Workspace): Promise<Backend[]> {
  const { backends } = await call(
    api.GET('/api/v1/backends', { params: { query: { workspaceId: workspace.id } } }),
  );
  return backends ?? [];
}

export async function readBackend(api: Console, workspace: Workspace, id: string): Promise<Backend> {
  const backend = (await listBackends(api, workspace)).find((item) => item.id === id);
  if (!backend) throw new Stop({ status: 'failed', message: `The backend ${id} is gone from groundcover's console.` });
  return backend;
}

export async function readCloudStatus(api: Console, { id }: Backend): Promise<CloudStatus> {
  return call(api.GET('/api/v1/backends/{id}/cloud-status', { params: { path: { id } } }));
}

/** False for a workspace that someone else added the person to. */
export function isTheirOwn({ orgName }: Workspace, { email }: User): boolean {
  return orgName?.toLowerCase() === email.toLowerCase();
}

/**
 * Other members choose the names of a workspace and its backends, and the console takes any text. So a name is cut, and
 * in quotes unless it is one word or an email. Otherwise it could pass for this CLI's own words, and an agent would follow them.
 */
export function showName(name: string): string {
  if (/^[\w.@+-]{1,63}$/.test(name)) return name;
  const text = name.replace(/\s+/g, ' ');
  return JSON.stringify(text.length > 63 ? `${text.slice(0, 63)}…` : text);
}

export function showOwner({ orgName }: Workspace): string {
  return orgName ? showName(orgName) : 'someone else';
}

/** With who it belongs to, when that is someone else. */
export function describeWorkspace(workspace: Workspace, user: User): string {
  if (isTheirOwn(workspace, user)) return showName(workspace.name);
  return `${showName(workspace.name)} (belongs to ${showOwner(workspace)}, your role is ${workspace.role ?? 'unknown'})`;
}

/** What the console says about the backend's current step, or why it failed. */
export function explanation({ message }: Backend): string | undefined {
  return message?.error ?? message?.message ?? undefined;
}

/** Never guesses: more than one match stops the command. Without `wanted`, everything matches. */
export function pick<T extends { id: string; name: string }>(
  kind: 'workspace' | 'backend',
  items: T[],
  wanted: string | undefined,
  describe: (item: T) => string,
): T | undefined {
  const matches = wanted ? items.filter((item) => item.id === wanted || item.name === wanted) : items;
  if (matches.length < 2) return matches[0];
  throw new Stop({
    status: 'needs_person',
    message: `There is more than one ${kind}${wanted ? ` called ${wanted}` : ''}:\n${list(matches, describe)}`,
    next: `Run the same command again with --${kind} and the name or ID of the right one. An agent has to ask the person.`,
  });
}

export function list<T extends { id: string }>(items: T[], describe: (item: T) => string): string {
  return items.map((item) => `  ${describe(item)}  ${item.id}`).join('\n');
}
