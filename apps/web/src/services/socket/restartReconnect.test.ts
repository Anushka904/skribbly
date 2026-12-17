import { afterEach, describe, expect, it, vi } from "vitest";
import { createRestartReconnectScheduler } from "./restartReconnect";

describe("createRestartReconnectScheduler", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("clamps short delays and reconnects only when the socket is still current and disconnected", () => {
    vi.useFakeTimers();
    const scheduler = createRestartReconnectScheduler();
    const reconnect = vi.fn();
    const shouldReconnect = vi.fn(() => true);

    scheduler.schedule(10, shouldReconnect, reconnect);
    vi.advanceTimersByTime(499);
    expect(reconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);

    expect(shouldReconnect).toHaveBeenCalledOnce();
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("clamps excessive delays to ten seconds", () => {
    vi.useFakeTimers();
    const scheduler = createRestartReconnectScheduler();
    const reconnect = vi.fn();

    scheduler.schedule(60_000, () => true, reconnect);
    vi.advanceTimersByTime(9_999);
    expect(reconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(reconnect).toHaveBeenCalledOnce();
  });

  it("does not reconnect when the socket was replaced or already reconnected", () => {
    vi.useFakeTimers();
    const scheduler = createRestartReconnectScheduler();
    const reconnect = vi.fn();

    scheduler.schedule(1_000, () => false, reconnect);
    vi.advanceTimersByTime(1_000);

    expect(reconnect).not.toHaveBeenCalled();
  });

  it("cancels a pending restart retry and replaces it when another notice arrives", () => {
    vi.useFakeTimers();
    const scheduler = createRestartReconnectScheduler();
    const firstReconnect = vi.fn();
    const secondReconnect = vi.fn();

    scheduler.schedule(1_000, () => true, firstReconnect);
    vi.advanceTimersByTime(400);
    scheduler.schedule(2_000, () => true, secondReconnect);
    vi.advanceTimersByTime(600);
    expect(firstReconnect).not.toHaveBeenCalled();
    expect(secondReconnect).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1_400);
    expect(secondReconnect).toHaveBeenCalledOnce();
  });

  it("allows explicit cancellation", () => {
    vi.useFakeTimers();
    const scheduler = createRestartReconnectScheduler();
    const reconnect = vi.fn();

    scheduler.schedule(1_000, () => true, reconnect);
    scheduler.cancel();
    vi.advanceTimersByTime(1_000);

    expect(reconnect).not.toHaveBeenCalled();
  });
});
