import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

/** The settings of a console that doesn't exist. Without them, the CLI would ask groundcover's real one. */
export const TEST_CONSOLE = {
  GROUNDCOVER_CONSOLE_URL: 'https://console.invalid',
  GROUNDCOVER_SIGN_IN_URL: 'https://sign-in.invalid',
  GROUNDCOVER_SIGN_IN_CLIENT_ID: 'cli',
  GROUNDCOVER_SIGN_IN_AUDIENCE: 'https://audience.invalid',
};

/** Goes away with the test. */
export async function temporaryFolder(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), 'groundcover-setup-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}
