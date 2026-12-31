import type { Config } from '../config.ts';
import { type Backend, call, type Console, readBackend, showName, waitForConsole, type Workspace } from '../console.ts';
import { type Chosen, progress, type Result, setupCommand, table } from '../result.ts';

export function isBuilding({ status }: Backend): boolean {
  return status === 'provisioning';
}

export function isReady({ status }: Backend): boolean {
  return ['active', 'updating', 'degraded'].includes(status ?? '');
}

export async function startProvisioning(api: Console, { id }: Backend): Promise<void> {
  await call(api.POST('/api/v1/backends/{id}/provision', { params: { path: { id } } }));
}

/** The build takes too long to wait for it, and goes on by itself. So this says how to see it. */
export function buildStarted(
  config: Config,
  { workspace, backend, chosen, forAgent }: {
    workspace: Workspace;
    backend: Backend;
    chosen: Chosen;
    forAgent: boolean;
  },
): Result {
  const status = setupCommand({ command: 'status', ...chosen });
  const next = [
    table([
      ['Watch it in the browser:', `${config.consoleUrl} (workspace ${showName(workspace.name)})`],
      ['Check it here:', status],
      ['Follow it here:', `${status} --follow`],
    ]),
  ];
  if (forAgent) {
    next.push(
      'An agent: give the person the browser link and tell them that the build has started. Then stay with it until the ' +
        'backend is ready or has failed: run the command with --follow in the background, if you are told when it ends. ' +
        "Otherwise check every 5 minutes, or if you can't, ask the person to come back in 30 minutes.",
    );
  }
  return {
    status: 'started',
    message: `The build of backend ${showName(backend.name)} has started. It usually takes 20 to 30 minutes and goes on without this command.`,
    next: next.join('\n\n'),
  };
}

/** Shows the progress until the build ends. */
export function followBuild(api: Console, workspace: Workspace, { id }: Backend): Promise<Backend> {
  let shown: string | undefined;
  return waitForConsole(
    async () => {
      const backend = await readBackend(api, workspace, id);
      const message = backend.message?.message ?? undefined;
      if (message && message !== shown) progress(`  ${message}`);
      shown = message;
      return backend;
    },
    (backend) => !isBuilding(backend),
    { deadline: Infinity, everySeconds: 5 },
  );
}
