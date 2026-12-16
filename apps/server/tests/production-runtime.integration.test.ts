import { io as createClient, type Socket } from "socket.io-client";
import { afterEach, describe, expect, it } from "vitest";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import { createApplicationServer } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const applications: Array<ReturnType<typeof createApplicationServer>> = [];
const clients: TestSocket[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  for (const application of applications.splice(0)) {
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => {
      application.io.close(() => resolve());
    });
  }
});

async function listen(application: ReturnType<typeof createApplicationServer>): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    application.httpServer.once("error", reject);
    application.httpServer.listen(0, "127.0.0.1", () => {
      application.httpServer.off("error", reject);
      resolve();
    });
  });
  const address = application.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Expected an IPv4 server address.");
  return "http://127.0.0.1:" + address.port;
}

function makeApplication(nodeEnv: "test" | "production" = "test") {
  const application = createApplicationServer({
    clientOrigins: ["https://skribbly.example"],
    nodeEnv,
    trustProxyHops: nodeEnv === "production" ? 1 : 0,
  });
  applications.push(application);
  return application;
}

async function connectedClient(url: string, origin: string): Promise<TestSocket> {
  const client = createClient(url, {
    transports: ["websocket"],
    reconnection: false,
    extraHeaders: { Origin: origin },
  }) as TestSocket;
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => resolve());
    client.once("connect_error", reject);
  });
  return client;
}

describe("production HTTP readiness and socket policy", () => {
  it("exposes minimal liveness, readiness and the backward-compatible health contract", async () => {
    const application = makeApplication();
    const url = await listen(application);

    const live = await fetch(url + "/livez");
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: "ok" });

    const ready = await fetch(url + "/readyz");
    expect(ready.status).toBe(200);
    expect(await ready.json()).toEqual({ status: "ready" });

    const legacy = await fetch(url + "/health");
    expect(legacy.status).toBe(200);
    expect(await legacy.json()).toEqual({
      status: "ok",
      service: "skribbly-server",
      timestamp: expect.any(Number),
    });

    expect(legacy.headers.get("x-content-type-options")).toBe("nosniff");
    expect(legacy.headers.get("x-frame-options")).toBe("DENY");
    expect(legacy.headers.get("cache-control")).toBe("no-store");
    expect(legacy.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
  });

  it("marks readiness unavailable before draining while liveness stays healthy", async () => {
    const application = makeApplication();
    const url = await listen(application);
    application.beginShutdown();

    const ready = await fetch(url + "/readyz");
    expect(ready.status).toBe(503);
    expect(ready.headers.get("retry-after")).toBe("3");
    expect(await ready.json()).toEqual({ status: "not_ready" });

    const live = await fetch(url + "/livez");
    expect(live.status).toBe(200);
  });

  it("accepts a configured secure browser origin and rejects an untrusted one", async () => {
    const application = makeApplication("production");
    const url = await listen(application);

    const accepted = await connectedClient(url, "https://skribbly.example");
    expect(accepted.connected).toBe(true);

    const rejected = createClient(url, {
      transports: ["websocket"],
      reconnection: false,
      extraHeaders: { Origin: "https://evil.example" },
    });
    clients.push(rejected);
    await expect(new Promise<void>((resolve, reject) => {
      rejected.once("connect", () => resolve());
      rejected.once("connect_error", reject);
    })).rejects.toThrow();
  });

  it("requires a browser Origin header on production Socket.IO connections", async () => {
    const application = makeApplication("production");
    const url = await listen(application);
    const client = createClient(url, { transports: ["websocket"], reconnection: false });
    clients.push(client);
    await expect(new Promise<void>((resolve, reject) => {
      client.once("connect", () => resolve());
      client.once("connect_error", reject);
    })).rejects.toThrow();
  });

  it("notifies connected clients before the process stops accepting new work", async () => {
    const application = makeApplication();
    const url = await listen(application);
    const client = await connectedClient(url, "https://skribbly.example");
    const notice = new Promise<{ retryAfterMs: number }>((resolve) => {
      client.once("server:restarting", resolve);
    });

    application.beginShutdown();
    await expect(notice).resolves.toEqual({ retryAfterMs: 2_500 });
    expect(await (await fetch(url + "/readyz")).status).toBe(503);
  });
});
