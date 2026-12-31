import { createInterface } from 'node:readline/promises';
import type { Readable, Writable } from 'node:stream';
import { Stop } from './result.ts';

export type Terminal = { input: Readable & { isTTY?: boolean }; output: Writable & { isTTY?: boolean } };

export const TERMINAL: Terminal = { input: process.stdin, output: process.stderr };

export function hasPerson({ input, output }: Terminal): boolean {
  return Boolean(input.isTTY && output.isTTY);
}

/** Asks until the answer is accepted. */
export async function ask(
  question: string,
  { rule, accepts }: { rule: string; accepts: (answer: string) => boolean },
  terminal: Terminal,
): Promise<string> {
  for (;;) {
    const answer = await read(`${question}: `, terminal);
    if (answer === undefined) throw new Stop({ status: 'needs_person', message: 'Stopped. Nothing was changed.' });
    if (accepts(answer)) return answer;
    terminal.output.write(`${rule}\n`);
  }
}

/**
 * Returns after a person says yes in a terminal, or with --auto-approve. Otherwise it stops at once when
 * there is no terminal, because an agent's shell never shows the question and would answer it with
 * whatever is piped in. The agent then asks the person in the chat, and `approved` has the options that hold
 * its next run to what the person saw.
 */
export async function requireApproval(
  preview: string,
  { autoApprove, approved }: { autoApprove?: boolean; approved: string },
  terminal: Terminal,
): Promise<void> {
  if (!autoApprove && !hasPerson(terminal)) {
    throw new Stop({
      status: 'needs_person',
      message: `This needs the person's approval. Nothing was changed.\n\n${preview}`,
      next:
        'Show the person all of this, in the same words. Only if they say yes, run the same command again with these ' +
        `options added:\n  --auto-approve ${approved}`,
    });
  }

  terminal.output.write(`\n${preview}\n\n`);
  if (autoApprove) return;
  const answer = await read('Go ahead? (y/N) ', terminal);
  if (!/^y(es)?$/i.test(answer ?? '')) {
    throw new Stop({ status: 'needs_person', message: 'Not approved. Nothing was changed.' });
  }
}

/** Undefined when the person closes the question, with Ctrl-C or Ctrl-D. */
async function read(question: string, { input, output }: Terminal): Promise<string | undefined> {
  const prompt = createInterface({ input, output });
  const closed = new Promise<undefined>((resolve) => prompt.once('close', () => resolve(undefined)));
  const answer = await Promise.race([prompt.question(question), closed]);
  prompt.close();
  return answer?.trim();
}
