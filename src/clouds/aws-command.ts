import { execFile } from 'node:child_process';
import { delimiter } from 'node:path';
import { clean, quote, Stop } from '../result.ts';
import { waitUntil } from '../wait.ts';

export type Stack = {
  status: string;
  externalId?: string;
  roleArn?: string;
};

export type Role = {
  arn: string;
  /** Says who may use the role, as JSON. */
  trust: string;
};

type Output = { ok: boolean; stdout: string; stderr: string; missing: boolean };

const SECRETS = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN'];

/** The user's own `aws` command. Credentials stay with it: this code never reads them. */
export class Aws {
  readonly region: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(region: string, env: NodeJS.ProcessEnv) {
    this.region = region;
    // Without the settings that would make `aws` ask, or print something else than JSON.
    this.env = { ...env, AWS_PAGER: '', AWS_CLI_AUTO_PROMPT: 'off', AWS_DEFAULT_OUTPUT: 'json' };
    if (env.PATH) this.env.PATH = withoutPackages(env.PATH);
  }

  async account(): Promise<string> {
    const args = ['sts', 'get-caller-identity', '--region', this.region];
    const output = await this.run(args);
    if (output.missing) {
      throw awsUnavailable(
        'The aws command is not installed.',
        'A person has to install the AWS CLI (https://aws.amazon.com/cli/) and sign in to it.',
      );
    }
    if (!output.ok) {
      throw awsUnavailable(
        `aws could not tell which account it uses: ${lastLine(output.stderr)}`,
        `A person has to get this to work in their own terminal:\n  aws ${args.map(quote).join(' ')}\n` +
          'It may need a sign-in, a code or another region.',
      );
    }
    return parse<{ Account: string }>(output).Account;
  }

  async findRole(name: string): Promise<Role | undefined> {
    const output = await this.run(['iam', 'get-role', '--role-name', name, '--region', this.region]);
    if (!output.ok) {
      if (output.stderr.includes('NoSuchEntity')) return undefined;
      throw awsFailed(`check if the role ${name} exists`, output);
    }
    const { Role: role } = parse<{ Role: { Arn: string; AssumeRolePolicyDocument: unknown } }>(output);
    return { arn: role.Arn, trust: JSON.stringify(role.AssumeRolePolicyDocument) };
  }

  async findStack(name: string): Promise<Stack | undefined> {
    const output = await this.run(this.args('describe-stacks', '--stack-name', name));
    if (!output.ok) {
      if (output.stderr.includes('does not exist')) return undefined;
      throw awsFailed('read the stack', output);
    }
    const [stack] = parse<{ Stacks: AwsStack[] }>(output).Stacks;
    return (
      stack && {
        status: stack.StackStatus,
        externalId: stack.Parameters?.find((p) => p.ParameterKey === 'ExternalId')?.ParameterValue,
        roleArn: stack.Outputs?.find((o) => o.OutputKey === 'RoleArn')?.OutputValue,
      }
    );
  }

  async createStack(args: string[]): Promise<void> {
    const output = await this.run(args);
    if (!output.ok) throw awsFailed('create the stack', output);
  }

  async waitForStack(name: string, deadline: number): Promise<Stack | undefined> {
    return waitUntil(
      () => this.findStack(name),
      (stack) => !stack?.status.endsWith('_IN_PROGRESS'),
      { deadline, everySeconds: 5, canPass: () => true },
    );
  }

  /** The reason AWS gave for the first resource that failed. */
  async stackFailure(name: string): Promise<string | undefined> {
    const output = await this.run(this.args('describe-stack-events', '--stack-name', name));
    if (!output.ok) return undefined;
    const { StackEvents } = parse<{ StackEvents: { ResourceStatus?: string; ResourceStatusReason?: string }[] }>(output);
    return StackEvents.findLast((event) => event.ResourceStatus === 'CREATE_FAILED')?.ResourceStatusReason;
  }

  args(command: string, ...rest: string[]): string[] {
    return ['cloudformation', command, '--region', this.region, ...rest];
  }

  private run(args: string[]): Promise<Output> {
    return new Promise((resolve) => {
      const child = execFile('aws', args, { env: this.env }, (error, stdout, stderr) => {
        resolve({ ok: !error, stdout, stderr: this.withoutSecrets(stderr), missing: error?.code === 'ENOENT' });
      });
      // An open input lets aws wait forever for a code. In a real terminal it asks the person there instead.
      child.stdin?.end();
    });
  }

  /** aws repeats some settings in its errors, such as a SOCKS proxy with its password. */
  private withoutSecrets(text: string): string {
    return SECRETS.reduce((shown, name) => {
      const value = this.env[name]?.trim();
      return value ? shown.replaceAll(value, '***') : shown;
    }, text);
  }
}

/** `npx` puts the current project's packages first, and one of them could have its own `aws`. */
function withoutPackages(path: string): string {
  return path
    .split(delimiter)
    .filter((folder) => !/(^|[\\/])node_modules[\\/]\.bin[\\/]?$/.test(folder))
    .join(delimiter);
}

type AwsStack = {
  StackStatus: string;
  Parameters?: { ParameterKey: string; ParameterValue: string }[];
  Outputs?: { OutputKey: string; OutputValue: string }[];
};

/** One option per line, so the person can read what runs. Built from the arguments that run. */
export function preview(args: string[]): string {
  return `  aws${args.map((arg) => `${arg.startsWith('--') ? '\n   ' : ''} ${quote(arg)}`).join('')}`;
}

function awsUnavailable(message: string, fix: string): Stop {
  return new Stop({
    status: 'needs_person',
    message,
    next: `${fix} Then run the same command again. Without aws, set up in groundcover's console in the browser.`,
  });
}

function awsFailed(action: string, output: Output): Stop {
  return new Stop({
    status: 'failed',
    message: `aws could not ${action}: ${lastLine(output.stderr)}`,
    next:
      'A person has to fix this in AWS. The aws login has to be valid, and allowed to create CloudFormation stacks and IAM roles. ' +
      'Then run the same command again.',
  });
}

function parse<T>({ stdout }: Output): T {
  return clean(JSON.parse(stdout) as T);
}

function lastLine(text: string): string {
  return clean(text.trim().split('\n').at(-1) ?? '');
}
