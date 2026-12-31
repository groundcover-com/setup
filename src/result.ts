export type Status = 'done' | 'started' | 'running' | 'needs_person' | 'failed';

export type Result = {
  status: Status;
  message: string;
  next?: string;
};

export const EXIT_CODE: Record<Status, number> = {
  done: 0,
  started: 0,
  failed: 1,
  needs_person: 3,
  running: 4,
};
export const USAGE_EXIT_CODE = 2;

/** Ends the command early with a result to print. */
export class Stop extends Error {
  readonly result: Result;

  constructor(result: Result) {
    super(result.message);
    this.result = result;
  }
}

export class UsageError extends Error {}

export const SUPPORT = 'Help: support@groundcover.com or https://www.groundcover.com/join-slack';

/** `fetch` got no answer, only a part of it, or something else than JSON, such as a company proxy's own page. */
export function isUnreachable(error: unknown): boolean {
  if (error instanceof SyntaxError) return true;
  return error instanceof TypeError && ['fetch failed', 'terminated'].includes(error.message);
}

export function format(result: Result, { json }: { json: boolean }): string {
  if (json) return `${JSON.stringify(result, null, 2)}\n`;
  return `${[result.message, result.next].filter(Boolean).join('\n\n')}\n`;
}

/**
 * Removes line breaks and terminal codes from every text in an answer of the console or the cloud. In a
 * workspace's name, for example, they could fake a line of this CLI, and an agent would believe it.
 */
export function clean<T>(answer: T): T {
  if (answer === undefined) return answer;
  return JSON.parse(JSON.stringify(answer), (_key, value: unknown) =>
    typeof value === 'string' ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ') : value,
  );
}

/** Progress goes to stderr, so stdout holds only the result. */
export function progress(line: string): void {
  process.stderr.write(`${line}\n`);
}

export function finished(step: string): void {
  progress(`✓ ${step}`);
}

/** Lines up the values, so that people can scan them. */
export function table(rows: [name: string, value: string | undefined][]): string {
  const shown = rows.filter(([, value]) => value);
  const width = Math.max(...shown.map(([name]) => name.length));
  return shown.map(([name, value]) => `${name.padEnd(width)}  ${value}`).join('\n');
}

export function quote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** The way to type them, without those that have no value. */
export function asOptions(values: Record<string, string | null | undefined>): string {
  return Object.entries(values)
    .flatMap(([name, value]) => (value ? [`--${name} ${quote(value)}`] : []))
    .join(' ');
}

/** The options that a run needed to find the backend. The next run needs the same ones. */
export type Chosen = { workspace?: string; backend?: string };

/** How to run the setup again, or another command of it, the way that this run was started. */
export function setupCommand({ command, workspace, backend }: Chosen & { command?: 'status' | 'logout' } = {}): string {
  const script = process.argv[1] ?? '';
  return [
    script.includes('node_modules') ? 'npx @groundcover/setup' : `node ${quote(script)}`,
    command,
    asOptions({ workspace, backend }),
  ]
    .filter(Boolean)
    .join(' ');
}
