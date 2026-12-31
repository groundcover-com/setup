import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { UsageError } from './result.ts';

/** groundcover's public template of the AWS role. */
const AWS_TEMPLATE_URL =
  'https://groundcover-public-cloudformation-templates.s3.us-east-1.amazonaws.com/groundcover-managed-role/cloudformation.yaml';

/** groundcover's console. The client ID is public: it only tells the sign-in service that this CLI is asking. */
const PRODUCTION = {
  GROUNDCOVER_CONSOLE_URL: 'https://console.groundcover.com',
  GROUNDCOVER_SIGN_IN_URL: 'https://auth.groundcover.com',
  GROUNDCOVER_SIGN_IN_CLIENT_ID: 'owA75ddD83HXbXcpLERbvn1qWYJ8BO2m',
  GROUNDCOVER_SIGN_IN_AUDIENCE: 'https://groundcover-console',
};

export type Config = {
  consoleUrl: string;
  signInUrl: string;
  clientId: string;
  /** What the console expects a sign-in to be for. */
  audience: string;
  /** The only template that the CLI creates an AWS role from, whatever the console answers. */
  awsTemplateUrl: string;
  /** An existing AWS role to use instead of creating one. */
  awsRoleName?: string;
  sessionFile: string;
  env: NodeJS.ProcessEnv;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const names = Object.keys(PRODUCTION);
  const missing = names.filter((name) => !env[name]);
  const isProduction = missing.length === names.length;
  if (missing.length > 0 && !isProduction) throw new UsageError(`Set ${missing.join(' and ')} too, for the same console.`);
  const values = isProduction ? PRODUCTION : env;
  const { XDG_CONFIG_HOME: xdg = '' } = env;
  // A relative one, such as a `~` that nothing expanded, would put the session into the current project.
  const configHome = isAbsolute(xdg) ? xdg : join(homedir(), '.config');
  const consoleUrl = address('GROUNDCOVER_CONSOLE_URL', values);

  return {
    consoleUrl: consoleUrl.origin,
    signInUrl: address('GROUNDCOVER_SIGN_IN_URL', values).origin,
    clientId: values.GROUNDCOVER_SIGN_IN_CLIENT_ID!,
    audience: values.GROUNDCOVER_SIGN_IN_AUDIENCE!,
    awsTemplateUrl: env.GROUNDCOVER_AWS_TEMPLATE_URL ? address('GROUNDCOVER_AWS_TEMPLATE_URL', env).href : AWS_TEMPLATE_URL,
    awsRoleName: env.GROUNDCOVER_AWS_ROLE_NAME,
    // One file per console, so a session is never sent to another one.
    sessionFile: join(configHome, 'groundcover-setup', `${consoleUrl.host.replaceAll(':', '-')}.json`),
    env,
  };
}

/** Names the variable and not its value, which can hold a password. */
function address(name: string, env: NodeJS.ProcessEnv): URL {
  const value = env[name]!;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  // Others on the network could read a token that is sent over http, unless it stays on this machine.
  if (url?.protocol === 'https:' || (url?.protocol === 'http:' && url.hostname === '127.0.0.1')) return url;
  throw new UsageError(`${name} must be an address that starts with https://`);
}
