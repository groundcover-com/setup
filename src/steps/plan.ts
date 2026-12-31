import { type Cloud, CLOUD_IDS, cloudOf, NEXT_CLOUDS, REGION_EXAMPLES } from '../clouds/index.ts';
import {
  type Backend,
  type CloudProvider,
  type Console,
  describeWorkspace,
  isTheirOwn,
  listBackends,
  pick,
  showName,
  showOwner,
  type User,
  type Workspace,
} from '../console.ts';
import { ask, hasPerson, type Terminal } from '../person.ts';
import { quote, setupCommand, Stop, table, UsageError } from '../result.ts';
import { isBuilding, isReady } from './provision.ts';

export type Answers = { workspace?: string; backend?: string; cloud?: string; region?: string };

/** What to set up. `existing` is what the console already has. */
export type Plan = {
  workspace: { name: string; existing?: Workspace };
  backend: { name: string; cloudId: CloudProvider; region: string; existing?: Backend };
};

/** How to set up each cloud without this CLI. */
const GUIDES = 'https://docs.groundcover.com/architecture/byoc';

type Question = { question: string; rule: string; accepts: (answer: string) => boolean };

/** The same rules for names as in groundcover's console in the browser. */
const QUESTIONS: Record<keyof Answers, Question> = {
  workspace: {
    question: 'Name for the new workspace',
    rule: 'Use only lowercase letters, digits and single dashes, at most 63 characters.',
    accepts: (name) => name.length <= 63 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name),
  },
  backend: {
    question: 'Name for the new backend, which runs in your cloud account, such as prod',
    rule: 'Use at least 3 letters, digits and single dashes, starting with a letter.',
    accepts: (name) => name.length >= 3 && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/i.test(name),
  },
  cloud: {
    question: `Cloud (${CLOUD_IDS.join(', ')})`,
    rule: `Works today: ${CLOUD_IDS.join(', ')}. ${NEXT_CLOUDS}. Until then, follow the guides: ${GUIDES}`,
    accepts: (id) => (CLOUD_IDS as string[]).includes(id.toLowerCase()),
  },
  region: {
    question: `Region for the backend, such as ${REGION_EXAMPLES}`,
    rule: 'Use only lowercase letters, digits and dashes.',
    accepts: (region) => /^[a-z0-9-]+$/.test(region),
  },
};

/** Fills what the options leave out from the console, and then from the person. */
export async function makePlan(
  api: Console,
  user: User,
  options: Answers,
  terminal: Terminal,
): Promise<Plan> {
  const workspace = pick('workspace', user.workspaces ?? [], options.workspace, (item) => describeWorkspace(item, user));
  if (workspace && !isTheirOwn(workspace, user)) requireChosen(workspace, options);
  const backend =
    workspace && pick('backend', await listBackends(api, workspace), options.backend, ({ name }) => showName(name));
  if (!workspace) refuseId('workspace', options.workspace, user);
  if (!backend) refuseId('backend', options.backend, user);
  if (workspace?.role === 'read' && !(backend && (isBuilding(backend) || isReady(backend)))) throw readOnly(workspace);

  const needed: (keyof Answers)[] = [];
  if (!workspace) needed.push('workspace');
  if (!backend) needed.push('backend', 'cloud', 'region');
  const answers = await answer(needed, options, terminal);

  if (backend) requireSamePlace(backend, options);
  return {
    workspace: { name: workspace?.name ?? answers.workspace!, existing: workspace },
    backend: {
      name: backend?.name ?? answers.backend!,
      cloudId: backend?.cloudProvider ?? (answers.cloud?.toLowerCase() as CloudProvider),
      region: backend?.region ?? answers.region!,
      existing: backend,
    },
  };
}

/** A backend in someone else's workspace is theirs, but this person pays for it. So a name isn't enough. */
function requireChosen(workspace: Workspace, options: Answers): void {
  const { id, name, role } = workspace;
  if (options.workspace === id) return;
  throw new Stop({
    status: 'needs_person',
    message: `You were added to the workspace ${showName(name)}. It belongs to ${showOwner(workspace)}, and your role is ${role ?? 'unknown'}.`,
    next:
      `To use it, run the same command again with --workspace ${quote(id)}. To create your own, use another name with --workspace. ` +
      'An agent has to ask the person.',
  });
}

/** An ID that isn't found would otherwise pass as the name for a new workspace or backend. */
function refuseId(kind: 'workspace' | 'backend', given: string | undefined, { email }: User): void {
  if (!given || !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(given)) return;
  throw new Stop({
    status: 'needs_person',
    message: `There is no ${kind} with the ID ${given} that ${email} can use. Nothing was changed.`,
    next:
      `A person has to check the ID and who is signed in. To sign in as someone else, first run: ${setupCommand({ command: 'logout' })}\n` +
      `To create a new ${kind}, pass a name with --${kind}.`,
  });
}

function readOnly({ name }: Workspace): Stop {
  return new Stop({
    status: 'needs_person',
    message: `Your role in the workspace ${showName(name)} is read, so you can't set up a backend in it. Nothing was changed.`,
    next: 'Ask an admin of the workspace for the write role. To create your own workspace, use another name with --workspace.',
  });
}

async function answer(needed: (keyof Answers)[], options: Answers, terminal: Terminal): Promise<Answers> {
  for (const name of needed) {
    const given = options[name];
    if (given !== undefined && !QUESTIONS[name].accepts(given)) {
      throw new UsageError(`--${name} can't be "${given}". ${QUESTIONS[name].rule}`);
    }
  }
  const missing = needed.filter((name) => options[name] === undefined);
  if (missing.length > 0 && !hasPerson(terminal)) {
    const rows = missing.map((name): [string, string] => [
      `  --${name}`,
      `${QUESTIONS[name].question}. ${QUESTIONS[name].rule}`,
    ]);
    throw new Stop({
      status: 'needs_person',
      message: `These answers are missing:\n${table(rows)}`,
      next: 'Ask the person, then run the same command again with these options added.',
    });
  }

  const answers = { ...options };
  for (const name of missing) answers[name] = await ask(QUESTIONS[name].question, QUESTIONS[name], terminal);
  return answers;
}

function requireSamePlace(backend: Backend, options: Answers): void {
  const { region } = options;
  const cloud = options.cloud?.toLowerCase();
  if ((cloud ?? backend.cloudProvider) === backend.cloudProvider && (region ?? backend.region) === backend.region) {
    return;
  }
  throw new Stop({
    status: 'failed',
    message: `Backend ${showName(backend.name)} already exists in ${backend.cloudProvider} ${backend.region}, not in ${cloud ?? backend.cloudProvider} ${region ?? backend.region}.`,
    next: 'Leave out --cloud and --region to use it, or pass another name with --backend.',
  });
}

/** Stops for a backend that this CLI can't build. */
export function requireCloud({ backend }: Plan): Cloud {
  const cloud = cloudOf(backend.cloudId);
  if (backend.existing?.status === 'deleting' || backend.existing?.status === 'deleted') {
    throw new Stop({
      status: 'failed',
      message: `Backend ${showName(backend.name)} is being deleted.`,
      next: 'Pass another name with --backend to create a new one.',
    });
  }
  if (cloud) return cloud;
  throw new Stop({
    status: 'failed',
    message: `Backend ${showName(backend.name)} is on ${backend.cloudId ?? 'an unknown cloud'}, which this CLI can't set up yet.`,
    next: "A person can continue in groundcover's console in the browser.",
  });
}
