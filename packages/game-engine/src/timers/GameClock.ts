export interface ScheduledTask {
  cancel: () => void;
}

export interface GameScheduler {
  schedule: (callback: () => void, delayMs: number) => ScheduledTask;
}

export const systemGameScheduler: GameScheduler = {
  schedule(callback, delayMs) {
    const timer = setTimeout(callback, Math.max(0, delayMs));
    return { cancel: () => clearTimeout(timer) };
  },
};

export class GameClock {
  private task: ScheduledTask | null = null;

  constructor(private readonly scheduler: GameScheduler = systemGameScheduler) {}

  scheduleAt(deadline: number, now: () => number, callback: () => void): void {
    this.cancel();
    this.task = this.scheduler.schedule(callback, Math.max(0, deadline - now()));
  }

  cancel(): void {
    this.task?.cancel();
    this.task = null;
  }
}
