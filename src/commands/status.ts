import { cloudOf } from '../clouds/index.ts';
import type { Config } from '../config.ts';
import {
  type Backend,
  call,
  connectConsole,
  describeWorkspace,
  explanation,
  list,
  listBackends,
  pick,
  readCloudStatus,
  showName,
  type Workspace,
} from '../console.ts';
import { lastSteps } from '../last-steps.ts';
import { type Chosen, type Result, setupCommand, type Status, Stop, SUPPORT, table } from '../result.ts';
import { failedChecks } from '../steps/access.ts';
import { followBuild, isBuilding, isReady } from '../steps/provision.ts';

type Options = Chosen & { follow?: boolean };

/** Shows what is done, and changes nothing. With `follow`, it first waits for a build that is running. */
export async function status(config: Config, options: Options): Promise<Result> {
  const api = await connectConsole(config);
  const user = await call(api.GET('/me'));
  const workspace = find('workspace', user.workspaces ?? [], options.workspace, (item) => describeWorkspace(item, user));
  const found =
    workspace && find('backend', await listBackends(api, workspace), options.backend, ({ name }) => showName(name));
  const backend = options.follow && found && isBuilding(found) ? await followBuild(api, workspace, found) : found;

  const account = backend && cloudOf(backend.cloudProvider)?.account(backend);
  const failed = account && !isBuilding(backend) && !isReady(backend) ? failedChecks(await readCloudStatus(api, backend)) : '';
  const detail = failed
    ? `groundcover can't build in the account yet. These checks of the access failed:\n${failed}`
    : backend && explanation(backend);
  return {
    status: resultOf(backend),
    message: table([
      ['Signed in', user.email],
      ['Console', config.consoleUrl],
      ['Workspace', workspace ? describeWorkspace(workspace, user) : 'no workspace yet'],
      ['Backend', backend ? `${showName(backend.name)}, ${backend.cloudProvider} ${backend.region}` : 'no backend yet'],
      ['Account', account],
      ['Status', backend && `${backend.status}${detail ? `: ${detail}` : ''}`],
    ]),
    next: nextStep(options, workspace, backend),
  };
}

/** `done` only when the backend is ready, so that a script can wait for it. */
function resultOf(backend: Backend | undefined): Status {
  if (!backend || backend.status === 'pending') return 'needs_person';
  if (isReady(backend)) return 'done';
  return isBuilding(backend) ? 'running' : 'failed';
}

function nextStep(chosen: Chosen, workspace?: Workspace, backend?: Backend): string {
  if (workspace && backend && isReady(backend)) return lastSteps(workspace, backend);
  if (backend && isBuilding(backend)) {
    return 'The build goes on without this command. Check again in 5 minutes, or add --follow to follow it here.';
  }
  if (backend?.status === 'failed') {
    return (
      `A person has to see the reason and decide. To try again: ${setupCommand(chosen)}\n` +
      `What was already created stays in the account, and is billed there until it is deleted.\n${SUPPORT}`
    );
  }
  return `Continue with: ${setupCommand(chosen)}`;
}

function find<T extends { id: string; name: string }>(
  kind: 'workspace' | 'backend',
  items: T[],
  wanted: string | undefined,
  describe: (item: T) => string,
): T | undefined {
  const item = pick(kind, items, wanted, describe);
  if (item || !wanted) return item;
  const others = items.length > 0 ? ` There is:\n${list(items, describe)}` : '';
  throw new Stop({ status: 'failed', message: `There is no ${kind} called ${wanted}.${others}` });
}
