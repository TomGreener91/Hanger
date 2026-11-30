const inFlight = new Set<Promise<unknown>>();
let restarting = false;

/** Run a disk or share write so an update restart waits for it instead of killing it mid-sync. */
export async function guardWrite<T>(run: () => T | Promise<T>): Promise<T> {
  if (restarting) throw new Error('Hangar is restarting to install an update');
  const task = (async () => run())();
  inFlight.add(task);
  try {
    return await task;
  } finally {
    inFlight.delete(task);
  }
}

/** Refuse new writes and wait for the running ones to settle. */
export async function drainWrites(): Promise<void> {
  restarting = true;
  await Promise.allSettled([...inFlight]);
}

/** Accept writes again after a restart that didn't happen. */
export function resumeWrites(): void {
  restarting = false;
}
