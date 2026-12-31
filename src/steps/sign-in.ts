import type { Config } from '../config.ts';
import { hasPerson, type Terminal } from '../person.ts';
import { progress, Stop } from '../result.ts';
import { finishLogin, pendingLogin, sessionCookie, startLogin } from '../session.ts';
import { waitUntil } from '../wait.ts';

/**
 * Returns when the person is signed in. An agent sees the output only when the command ends, so without a
 * terminal a new link ends it at once. The next run finds that sign-in and waits for the person.
 */
export async function signIn(config: Config, deadline: number, terminal: Terminal): Promise<void> {
  if (await sessionCookie(config)) return;

  const earlier = await pendingLogin(config);
  const pending = earlier ?? (await startLogin(config));
  const message =
    `Open this link, check that it shows the code ${pending.userCode}, and approve:\n  ${pending.url}\n` +
    'Approve only a sign-in that you or your agent started.';
  if (hasPerson(terminal)) progress(message);

  if (earlier || hasPerson(terminal)) {
    const approved = await waitUntil(() => finishLogin(config, pending), Boolean, {
      deadline,
      everySeconds: pending.everySeconds,
    });
    if (approved) return;
  }
  throw new Stop({
    status: 'needs_person',
    message: `The person has to sign in. ${message}`,
    next:
      'Write the link and the code to the person in your own message, because they may not see this output. Then run the ' +
      'same command again right away. It waits for them.',
  });
}
