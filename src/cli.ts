#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { CLOUD_IDS, NEXT_CLOUDS, REGION_EXAMPLES } from './clouds/index.ts';
import { logout } from './commands/logout.ts';
import { setup } from './commands/setup.ts';
import { status } from './commands/status.ts';
import { type Config, loadConfig } from './config.ts';
import { useProxy } from './proxy.ts';
import { clean, EXIT_CODE, format, isUnreachable, type Result, Stop, SUPPORT, USAGE_EXIT_CODE, UsageError } from './result.ts';

const OPTIONS = {
  workspace: { type: 'string' },
  backend: { type: 'string' },
  cloud: { type: 'string' },
  region: { type: 'string' },
  'auto-approve': { type: 'boolean' },
  account: { type: 'string' },
  wait: { type: 'string' },
  follow: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
} as const;

type OptionName = keyof typeof OPTIONS;
type Options = Parameters<typeof setup>[1] & Parameters<typeof status>[1];
type Command = { accepts: OptionName[]; run: (config: Config, options: Options) => Promise<Result> };

/** What runs without a command. */
const SETUP: Command = {
  accepts: ['workspace', 'backend', 'cloud', 'region', 'auto-approve', 'account', 'wait'],
  run: setup,
};
const COMMANDS: Record<string, Command> = {
  status: { accepts: ['workspace', 'backend', 'follow'], run: status },
  logout: { accepts: [], run: logout },
};

const HELP = `Set up groundcover: sign in, create a workspace, and build a backend in your cloud account.
The backend is the part of groundcover that stores your data.

  npx @groundcover/setup           Do the setup until the build starts. Running it again continues where it stopped
  npx @groundcover/setup status    Show what is done, and change nothing. With --follow, wait until the build ends
  npx @groundcover/setup logout    End the sign-in

Options of the setup (status takes the first two as well):
  --workspace <name>    An existing workspace (name or ID), or the name for a new one
  --backend <name>      An existing backend (name or ID), or the name for a new one
  --cloud <cloud>       For a new backend: ${CLOUD_IDS.join(', ')}. ${NEXT_CLOUDS}
  --region <region>     For a new backend, such as ${REGION_EXAMPLES}
  --auto-approve        Don't ask before creating things. Use it only after the person said yes
  --account <id>        The cloud account that the person said yes to. In any other one, the setup stops
  --wait <seconds>      How long to wait for the sign-in and the access. Without a terminal: 90

In a terminal, it asks for what is missing. An agent gets a message that says what to ask the person,
and runs the same command again.

--json prints the result as JSON. It is only for scripts: an agent should read the plain text.
Exit codes: 0 done or the build has started, 1 failed, 2 wrong usage, 3 needs the person, 4 run it again
For status: 0 the backend is ready, 1 it failed, 3 the setup isn't finished, 4 it is still being built

${SUPPORT}
`;

async function main(argv: string[]): Promise<number> {
  const { command, options, json, help } = parse(argv);
  if (help) {
    process.stdout.write(HELP);
    return 0;
  }
  const result = await runCommand(command, options);
  process.stdout.write(format(result, { json }));
  return EXIT_CODE[result.status];
}

function parse(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  const { json = false, help = false, wait, ...rest } = values;
  const [name, ...extra] = positionals;
  const command = name === undefined ? SETUP : COMMANDS[name];
  if (!command) throw new UsageError(`There is no command "${name}". To do the setup, run it without a command.`);
  if (extra.length > 0) throw new UsageError(`Too many words: ${positionals.join(' ')}`);
  for (const option of Object.keys(values) as OptionName[]) {
    if (!['json', 'help', ...command.accepts].includes(option)) {
      throw new UsageError(`${name ?? 'The setup'} has no option --${option}.`);
    }
    // Such as an unset variable in quotes. Taken as left out, it could start the build of a backend that nobody named.
    if (values[option] === '') throw new UsageError(`--${option} is empty.`);
  }
  if (wait !== undefined && !/^\d+$/.test(wait)) throw new UsageError('--wait takes a number of seconds.');
  return { command, options: { ...rest, wait: wait === undefined ? undefined : Number(wait) }, json, help };
}

async function runCommand(command: Command, options: Options): Promise<Result> {
  let config: Config | undefined;
  try {
    config = loadConfig();
    useProxy(config);
    return await command.run(config, options);
  } catch (error) {
    if (error instanceof Stop) return error.result;
    if (config && isUnreachable(error)) {
      return {
        status: 'failed',
        message: `Could not reach ${config.consoleUrl} or ${config.signInUrl}.`,
        next: 'Check the network, then run the same command again. A company network can need HTTPS_PROXY, and NODE_EXTRA_CA_CERTS for its certificate.',
      };
    }
    throw error;
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  const usage = error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS');
  process.stderr.write(`${clean(error instanceof Error ? error.message : String(error))}\n`);
  if (usage) process.stderr.write('Run with --help to see the commands and options.\n');
  process.exitCode = usage ? USAGE_EXIT_CODE : 1;
}
