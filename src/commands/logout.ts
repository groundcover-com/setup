import type { Config } from '../config.ts';
import type { Result } from '../result.ts';
import { clearSession, endSession, sessionCookie } from '../session.ts';

export async function logout(config: Config): Promise<Result> {
  const cookie = await sessionCookie(config);
  // Only the cookie can end the session, so it stays until that worked.
  if (cookie && !(await endSession(config, cookie))) {
    return {
      status: 'failed',
      message: "groundcover's console didn't end the session, so you are still signed in.",
      next: `Run the same command again in a few minutes. To only forget it on this machine, delete ${config.sessionFile}`,
    };
  }
  await clearSession(config);
  return { status: 'done', message: 'Signed out.' };
}
