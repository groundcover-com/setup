import { setTimeout as sleep } from 'node:timers/promises';

export type WaitOptions = {
  deadline: number;
  everySeconds?: number;
  /** Errors that can pass by themselves. They end the wait only after several in a row. */
  canPass?: (error: unknown) => boolean;
};

const MAX_FAILURES = 5;

/** Checks until `finished` or until the deadline, and returns the last value either way. */
export async function waitUntil<T>(
  check: () => Promise<T>,
  finished: (value: T) => boolean,
  { deadline, everySeconds = 2, canPass = () => false }: WaitOptions,
): Promise<T> {
  const isLast = () => Date.now() + everySeconds * 1000 > deadline;
  let failures = 0;
  for (;;) {
    try {
      const value = await check();
      if (finished(value) || isLast()) return value;
      failures = 0;
    } catch (error) {
      failures += 1;
      if (!canPass(error) || failures === MAX_FAILURES || isLast()) throw error;
    }
    await sleep(everySeconds * 1000);
  }
}
