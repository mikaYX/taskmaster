import { setImmediate } from 'node:timers/promises';

/**
 * Lets the server answer the requests already waiting. A loop computing the occurrences
 * of every task calls it between two of them, or nobody is served until it ends.
 */
export async function letOthersRun(): Promise<void> {
  await setImmediate();
}
