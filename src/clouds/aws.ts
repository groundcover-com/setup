import type { Config } from '../config.ts';
import { call } from '../console.ts';
import { progress, Stop, SUPPORT } from '../result.ts';
import { Aws, preview, type Role } from './aws-command.ts';
import type { Cloud, Connection } from './index.ts';

const ROLE_NAME = 'groundcover-managed';
/** With the last one, AWS undid an update that failed, so the role is as it was. */
const USABLE_STATUSES = ['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'];

/** Access is a role that groundcover assumes, made by the console's CloudFormation template. */
export const aws: Cloud = {
  name: 'AWS',
  async access(config, region, { isNewWorkspace }) {
    const role = await findRole(config, region);
    // It trusts only the workspace that it was made for. A role that the person names can trust more.
    if (role && isNewWorkspace && !config.awsRoleName) throw madeForAnother(`The role ${role.name} in this AWS account`);
    if (role) {
      return [
        `the role ${role.name}, which this account already has. groundcover uses it to build the backend`,
        'and keep it running. The setup creates no role and keeps this one as it is. If the role was made for',
        'another workspace, the setup stops.',
      ];
    }
    return [
      `a role for groundcover, ${ROLE_NAME}, to build the backend and keep it running.`,
      "It isn't a password, and only groundcover can use it. This public file lists what it can do:",
      config.awsTemplateUrl,
    ];
  },
  note: [
    'use an AWS account just for groundcover. In a shared account, treat this role as an admin:',
    'it can create other roles, see the other resources, costs and logs, answer support cases',
    'and ask AWS for higher limits',
  ],
  undo: "delete the backend in groundcover's console, then the role's stack in AWS if no other backend uses it",
  docs: 'https://docs.groundcover.com/architecture/byoc/setup-byoc-with-aws',
  exampleRegion: 'us-east-1',

  currentAccount: (config, region) => new Aws(region, config.env).account(),

  async connect(connection) {
    const { api, backend, account } = connection;
    const roleArn = await findOrCreateRole(connection);
    const actual = accountOf(roleArn);
    if (actual !== account) {
      throw loginChanged(
        account,
        `The role for groundcover is in the AWS account ${actual}, so the setup didn't use it. If this run created its stack, delete it there.`,
      );
    }
    await call(
      api.PUT('/api/v1/backends/{id}/role-arn', { params: { path: { id: backend.id } }, body: { roleArn } }),
    );
    return { ...backend, roleArn };
  },

  account: ({ roleArn }) => (roleArn ? accountOf(roleArn) : undefined),
};

function accountOf(roleArn: string): string | undefined {
  return roleArn.split(':')[4];
}

/** Reuses this backend's stack when an earlier run created it, or a role that the account already has. */
async function findOrCreateRole({ config, api, backend, account, deadline }: Connection): Promise<string> {
  const { stackName, templateUrl } = await call(
    api.POST('/api/v1/backends/{id}/cloudformation', { params: { path: { id: backend.id } } }),
  );
  // aws would read a file for some values, or take a comma for the start of another parameter.
  if (!/^groundcover-[\w-]+$/.test(stackName) || !/^[\w-]+$/.test(backend.externalId ?? '')) {
    throw new Stop({
      status: 'failed',
      message: "groundcover's console gave a stack name or an ID that isn't valid, so nothing was created in AWS.",
      next: SUPPORT,
    });
  }
  const command = new Aws(backend.region!, config.env);
  if (config.awsRoleName || !(await command.findStack(stackName))) {
    const role = await findRole(config, backend.region!);
    if (role) {
      // The console gives all AWS backends of a workspace the same ID, so that they can share the role.
      if (!role.trust.includes(`"${backend.externalId}"`)) throw madeForAnother(`The role ${role.name} in this AWS account`);
      progress(`This AWS account already has the role ${role.name}, so the setup uses it and doesn't create one.`);
      return role.arn;
    }
    // The person approved this CLI's template, and the role gets whatever is in it.
    if (templateUrl !== config.awsTemplateUrl) {
      throw new Stop({
        status: 'failed',
        message: `groundcover's console asks for a role that this version of the CLI doesn't know, so it created nothing in AWS:\n  ${templateUrl}`,
        next: `Try the newest version of the CLI.\n${SUPPORT}`,
      });
    }
    const current = await command.account();
    if (current !== account) {
      throw loginChanged(account, `Your aws login is now in the AWS account ${current}, so the setup created nothing in it.`);
    }
    const args = command.args(
      'create-stack',
      '--stack-name',
      stackName,
      '--template-url',
      templateUrl,
      '--parameters',
      `ParameterKey=RoleName,ParameterValue=${ROLE_NAME}`,
      `ParameterKey=ExternalId,ParameterValue=${backend.externalId}`,
      '--capabilities',
      'CAPABILITY_NAMED_IAM',
    );
    progress(
      `Creating the role ${ROLE_NAME} with your aws login. This usually takes a minute or two.\n${preview(args)}\n` +
        'Keep this stack as long as a backend uses the role in it.',
    );
    await command.createStack(args);
  }

  const name = `The AWS stack ${stackName}`;
  const stack = await command.waitForStack(stackName, deadline);
  if (stack?.status.endsWith('_IN_PROGRESS')) {
    throw new Stop({
      status: 'running',
      message: `${name} is still being created.`,
      next: `Run the same command again to keep waiting, with --account ${account} so that it stays in this account.`,
    });
  }
  if (!stack || !USABLE_STATUSES.includes(stack.status)) {
    const reason = await command.stackFailure(stackName);
    throw new Stop({
      status: 'failed',
      message: `${name} failed (${stack?.status ?? 'gone'}): ${reason ?? 'AWS gives no reason'}`,
      next: `A person has to fix the reason and delete the stack in AWS. Then run the same command again.\n${SUPPORT}`,
    });
  }
  if (stack.externalId !== backend.externalId || !stack.roleArn) {
    throw madeForAnother(name);
  }
  return stack.roleArn;
}

async function findRole(config: Config, region: string): Promise<(Role & { name: string }) | undefined> {
  const name = config.awsRoleName ?? ROLE_NAME;
  const role = await new Aws(region, config.env).findRole(name);
  if (role) return { ...role, name };
  if (!config.awsRoleName) return undefined;
  throw new Stop({
    status: 'failed',
    message: `This AWS account has no role ${name}.`,
    next: 'Correct GROUNDCOVER_AWS_ROLE_NAME, or unset it to let the setup create a role.',
  });
}

function loginChanged(approved: string, message: string): Stop {
  return new Stop({
    status: 'needs_person',
    message: `The approval is for the AWS account ${approved}. ${message}`,
    next: `A person has to sign aws in to ${approved} again. Then run the same command again, with --account ${approved}.`,
  });
}

function madeForAnother(name: string): Stop {
  return new Stop({
    status: 'failed',
    message: `${name} was made for another groundcover workspace, so this backend can't use it.`,
    next: 'A person has to sign aws in to another AWS account. Then run the same command again.',
  });
}
