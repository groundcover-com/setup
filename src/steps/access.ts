import type { Cloud, Connection } from '../clouds/index.ts';
import { call, type CloudStatus, readCloudStatus, waitForConsole } from '../console.ts';
import { finished, progress, Stop, SUPPORT } from '../result.ts';

/** Connects the cloud account, unless an earlier run did, and has the console check the access. */
export async function giveAccess(cloud: Cloud, connection: Connection): Promise<void> {
  const connected = cloud.account(connection.backend);
  // The console could answer this for a backend that it just registered, and then nobody approved the account.
  if (connected && connected !== connection.account) {
    throw new Stop({
      status: 'failed',
      message:
        `groundcover's console says that this backend is already connected to the ${cloud.name} account ${connected}, ` +
        `but the approval is for ${connection.account}. So the setup didn't start the build.`,
      next: SUPPORT,
    });
  }
  const backend = connected ? connection.backend : await cloud.connect(connection);
  await check(cloud, { ...connection, backend });
  finished(`${cloud.name} account ${cloud.account(backend)} connected`);
}

async function check(cloud: Cloud, { api, backend, deadline }: Connection): Promise<void> {
  const before = await readCloudStatus(api, backend);
  // The checks can take longer than an agent's run, and then they end between two runs.
  if (before.validations?.is_ready && !before.validations.is_running) return;
  progress('To check the access, groundcover creates a few test resources in the account, such as a bucket, and deletes them.');
  await call(api.POST('/api/v1/backends/{id}/validate', { params: { path: { id: backend.id } } }));
  const now = await waitForConsole(
    () => readCloudStatus(api, backend),
    (latest) => checkedSince(before, latest),
    { deadline },
  );

  if (!checkedSince(before, now)) {
    const earlier = failedChecks(before);
    throw new Stop({
      status: 'running',
      message: `groundcover is still checking the access.${earlier && ` The last check found:\n${earlier}`}`,
      next: 'Run the same command again to keep waiting.',
    });
  }
  for (const { name, reason, blocks } of problemsIn(now)) if (!blocks) progress(`Warning from ${name}: ${reason}`);
  if (now.validations?.is_ready) return;
  throw new Stop({
    status: 'failed',
    message: `groundcover can't build in the ${cloud.name} account ${cloud.account(backend)} yet. These checks failed:\n${failedChecks(now)}`,
    next:
      'Run the same command again first, because new access can need a moment. If the checks fail again, ' +
      `a person has to fix the reasons in ${cloud.name}.\n${SUPPORT}`,
  });
}

/** The console keeps the previous results until the new checks report. */
function checkedSince(before: CloudStatus, { validations, last_update }: CloudStatus): boolean {
  return Boolean(validations?.items.length && !validations.is_running && last_update !== before.last_update);
}

/** One line per check that failed, once the checks are done. */
export function failedChecks(status: CloudStatus): string {
  if (status.validations?.is_running) return '';
  const failed = problemsIn(status).filter(({ blocks }) => blocks);
  return failed.map(({ name, reason }) => `  ${name}: ${reason}`).join('\n');
}

function problemsIn({ validations }: CloudStatus) {
  return (validations?.items ?? []).flatMap(({ name, status, is_ready, error }) => {
    const result = status ?? (is_ready ? 'pass' : 'failed');
    // Such as aws_validate_s3_bucket_creation.
    const words = name.replace(/^(aws|gcp|azure)_(validate_)?/, '').replaceAll('_', ' ');
    return result === 'pass' ? [] : [{ name: words, reason: error, blocks: result === 'failed' }];
  });
}
