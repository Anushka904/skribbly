export interface RestartReconnectScheduler {
  schedule(
    retryAfterMs: number,
    shouldReconnect: () => boolean,
    reconnect: () => void,
  ): void;
  cancel(): void;
}

/** Schedule one guarded reconnect after a controlled server restart notice. */
export function createRestartReconnectScheduler(
  scheduleTimer: typeof setTimeout = setTimeout,
  clearTimer: typeof clearTimeout = clearTimeout,
): RestartReconnectScheduler {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const cancel = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  return {
    schedule(retryAfterMs, shouldReconnect, reconnect) {
      cancel();
      const delay = Number.isFinite(retryAfterMs)
        ? Math.max(500, Math.min(10_000, Math.trunc(retryAfterMs)))
        : 2_500;
      timer = scheduleTimer(() => {
        timer = null;
        if (shouldReconnect()) reconnect();
      }, delay);
    },
    cancel,
  };
}
