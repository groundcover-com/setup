import type { Cloud } from '../clouds/index.ts';
import type { Config } from '../config.ts';
import {
  type Backend,
  call,
  connectConsole,
  type Console,
  describeWorkspace,
  explanation,
  readBackend,
  showName,
  type User,
  type Workspace,
} from '../console.ts';
import { lastSteps } from '../last-steps.ts';
import { hasPerson, requireApproval, TERMINAL } from '../person.ts';
import { asOptions, finished, type Result, Stop, table } from '../result.ts';
import { giveAccess } from '../steps/access.ts';
import { type Answers, makePlan, type Plan, requireCloud } from '../steps/plan.ts';
import { buildStarted, isBuilding, isReady, startProvisioning } from '../steps/provision.ts';
import { signIn } from '../steps/sign-in.ts';

/** Agents limit how long a command can run, some to two minutes. */
const AGENT_WAIT_SECONDS = 90;

type Options = Answers & { 'auto-approve'?: boolean; account?: string; wait?: number };

/**
 * Does the whole setup, up to the start of the build. It finds what is already done from the console's state, so
 * running it again always continues, also from another machine.
 */
export async function setup(config: Config, options: Options, terminal = TERMINAL): Promise<Result> {
  const waitSeconds = options.wait ?? (hasPerson(terminal) ? Infinity : AGENT_WAIT_SECONDS);
  const deadline = Date.now() + waitSeconds * 1000;
  await signIn(config, deadline, terminal);
  const api = await connectConsole(config);
  const user = await call(api.GET('/me'));
  finished(`Signed in as ${user.email}`);

  const plan = await makePlan(api, user, options, terminal);
  const { existing } = plan.backend;
  const cloud = existing && (isBuilding(existing) || isReady(existing)) ? undefined : requireCloud(plan);
  let account = '';
  if (cloud) {
    const connected = existing && cloud.account(existing);
    account = connected ?? (await cloud.currentAccount(config, plan.backend.region));
    if (options.account && options.account !== account) throw otherAccount(options.account, account, cloud, connected !== undefined);
    const shown = await preview(config, user, plan, cloud, { account, isConnected: connected !== undefined });
    const approved = asOptions({ ...foundIn(plan, options), account });
    await requireApproval(shown, { autoApprove: options['auto-approve'], approved }, terminal);
  }

  const workspace =
    plan.workspace.existing ?? (await call(api.POST('/api/v1/workspaces', { body: { name: plan.workspace.name } })));
  finished(`Workspace ${showName(workspace.name)}`);
  const backend = existing ?? (await createBackend(api, workspace, plan));
  finished(`Backend ${showName(backend.name)}, ${backend.cloudProvider} ${backend.region}`);

  if (cloud) {
    await giveAccess(cloud, { config, api, backend, account, deadline });
    await startProvisioning(api, backend);
  }
  if (cloud || isBuilding(backend)) {
    return buildStarted(config, { workspace, backend, chosen: options, forAgent: !hasPerson(terminal) });
  }
  return { status: 'done', message: describeReady(backend), next: lastSteps(workspace, backend) };
}

function describeReady(backend: Backend): string {
  if (backend.status !== 'degraded') return `Backend ${showName(backend.name)} is ready.`;
  // It runs, but groundcover can't manage it.
  return `Backend ${showName(backend.name)} runs, but it has a warning: ${explanation(backend) ?? 'no reason given'}`;
}

/** What the options left out and the console had. By the next run, the console could have something else. */
function foundIn({ workspace, backend }: Plan, options: Options): Answers {
  return {
    workspace: options.workspace ? undefined : workspace.existing?.id,
    backend: options.backend ? undefined : backend.existing?.id,
    region: options.region ? undefined : backend.existing && backend.region,
  };
}

/** The login can change between an agent's two runs, for example when its next shell has no AWS_PROFILE. */
function otherAccount(approved: string, account: string, cloud: Cloud, isConnected: boolean): Stop {
  const toUseApproved = isConnected
    ? `This backend is already connected to ${account}. To use ${approved}, create another backend with --backend.`
    : `To use ${approved}, sign in to it in this shell, then run the same command again.`;
  return new Stop({
    status: 'needs_person',
    message: `The approval is for the ${cloud.name} account ${approved}, but this run would use ${account}. Nothing was changed.`,
    next:
      `${toUseApproved} To use ${account}, leave out --auto-approve and --account, ` +
      'so that the person sees what they approve.',
  });
}

/** Everything that this run may create, so that one yes covers it. */
async function preview(
  config: Config,
  user: User,
  { workspace, backend }: Plan,
  cloud: Cloud,
  { account, isConnected }: { account: string; isConnected: boolean },
): Promise<string> {
  const isNewWorkspace = !workspace.existing;
  const access = isConnected
    ? []
    : [...lines('Access', await cloud.access(config, backend.region, { isNewWorkspace })), ...lines('Note', cloud.note)];
  return table([
    ['Signed in', user.email],
    ['Console', config.consoleUrl],
    ['Workspace', workspace.existing ? describeWorkspace(workspace.existing, user) : `${workspace.name} (new, starts a trial)`],
    ['Backend', `${showName(backend.name)} on ${cloud.name}, ${backend.region}${backend.existing ? '' : ' (new)'}`],
    ['Last try', backend.existing && lastFailure(backend.existing)],
    ['Account', `${account} (${isConnected ? 'already connected' : `your current ${cloud.name} login`})`],
    ...access,
    ['Creates', 'a network, a cluster, a database, load balancers, storage and certificates'],
    ['Cost', `${cloud.name} bills this account for them until they are deleted`],
    ['To undo', cloud.undo],
    ['Read more', cloud.docs],
  ]);
}

/** A new try replaces the reason in the console, so show it before. Short, so it doesn't hide the rest. */
function lastFailure(backend: Backend): string | undefined {
  if (backend.status !== 'failed') return undefined;
  const reason = explanation(backend) ?? 'no reason given';
  return `failed: ${reason.length > 300 ? `${reason.slice(0, 300)}…` : reason}`;
}

async function createBackend(api: Console, workspace: Workspace, { backend }: Plan): Promise<Backend> {
  const { name, region, cloudId } = backend;
  const { id } = await call(
    api.POST('/api/v1/backends/init', { body: { name, region, workspaceId: workspace.id, cloud: cloudId } }),
  );
  return readBackend(api, workspace, id);
}

function lines(label: string, texts: string[]): [string, string][] {
  return texts.map((text, index) => [index ? ' ' : label, text]);
}
