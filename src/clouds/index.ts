import type { Config } from '../config.ts';
import type { Backend, CloudProvider, Console } from '../console.ts';
import { aws } from './aws.ts';

export type Connection = {
  config: Config;
  api: Console;
  backend: Backend;
  /** The account that the person approved. */
  account: string;
  /** When to stop waiting for the cloud. The result is then `running`. */
  deadline: number;
};

/** What differs between clouds. The rest of the CLI, and the console's checks, are the same for all. */
export type Cloud = {
  name: string;
  /**
   * What access groundcover gets in the current account, in lines for the preview that the person approves. Stops if
   * a new workspace can't get it, before that workspace is created.
   */
  access(config: Config, region: string, workspace: { isNewWorkspace: boolean }): Promise<string[]>;
  /** What to know before giving that access, for the same preview. */
  note: string[];
  /** How to remove what the setup made, for the same preview. */
  undo: string;
  /** groundcover's docs about the access. */
  docs: string;
  /** For the question about the region. */
  exampleRegion: string;
  /** The account that the person's own cloud command is signed in to. */
  currentAccount(config: Config, region: string): Promise<string>;
  /**
   * Gives groundcover access to the approved account, saves it in the console, and returns the backend with it.
   * Stops when the access would be in another account, because the login can change after the approval.
   */
  connect(connection: Connection): Promise<Backend>;
  /** The account that groundcover has access to, once connected. */
  account(backend: Backend): string | undefined;
};

/** To add a cloud, write its file next to aws.ts, list it here, and take it out of the line below. */
const CLOUDS: Partial<Record<CloudProvider, Cloud>> = { aws };
export const NEXT_CLOUDS = 'Google Cloud and Azure are coming next';

export const CLOUD_IDS = Object.keys(CLOUDS) as CloudProvider[];
export const REGION_EXAMPLES = Object.values(CLOUDS)
  .map(({ name, exampleRegion }) => `${exampleRegion} on ${name}`)
  .join(' or ');

/** Undefined for a cloud that only the console in the browser can set up, or when the console has no cloud. */
export function cloudOf(provider: CloudProvider | undefined): Cloud | undefined {
  return provider && CLOUDS[provider];
}
