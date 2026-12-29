/**
 * Keeps the screen on while `work` runs, so that a phone does not lock in the middle of an upload. A browser without
 * it, or one that says no (low battery), just goes on. The browser drops the lock when the person leaves the page, so
 * MSP asks again when they come back.
 */
export async function keepAwake<T>(work: () => Promise<T>): Promise<T> {
  let done = false;
  const locks: WakeLockSentinel[] = [];
  const letGo = () => { for (const lock of locks.splice(0)) void lock.release().catch(() => undefined); };
  const take = async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      locks.push(await navigator.wakeLock.request('screen'));
      // The answer can come after the end.
      if (done) letGo();
    } catch { /* The upload works without it. */ }
  };
  const back = () => void take();
  document.addEventListener('visibilitychange', back);
  back();
  try {
    return await work();
  } finally {
    done = true;
    document.removeEventListener('visibilitychange', back);
    letGo();
  }
}
