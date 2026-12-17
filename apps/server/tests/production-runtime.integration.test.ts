import { afterEach, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;
type Transport = "websocket" | "polling";

const CLIENT_ORIGIN = "https://skribbly-smoke.dev";
const applications: SkribblyApplication[] = [];
const clients: TestSocket[] = [];

async function startProductionServer(
  maxSocketConnections = 200,
  isReady: () => boolean = () => true,
): Promise<{ application: SkribblyApplication; url: string }> {
  const application = createApplicationServer({
    clientOrigin: CLIENT_ORIGIN,
    production: true,
    maxSocketConnections,
    isReady,
  });
  applications.push(application);

  await new Promise<void>((resolve, reject) => {
    application.httpServer.once("error", reject);
    application.httpServer.listen(0, "127.0.0.1", () => {
      application.httpServer.off("error", reject);
      resolve();
    });
  });

  const address = application.httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("The production-style test server did not expose a TCP port.");
  }

  return { application, url: "http://127.0.0.1:" + address.port };
}

function makeClient(
  url: string,
  options: { origin?: string; transport?: Transport; sessionToken?: string } = {},
): TestSocket {
  const client = createClient(url, {
    autoConnect: false,
    reconnection: false,
    timeout: 2_000,
    transports: [options.transport ?? "websocket"],
    ...(options.origin ? { extraHeaders: { Origin: options.origin } } : {}),
    ...(options.sessionToken ? { auth: { sessionToken: options.sessionToken } } : {}),
  }) as TestSocket;
  clients.push(client);
  return client;
}

function connect(client: TestSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
    client.connect();
  });
}

async function expectRejected(client: TestSocket): Promise<void> {
  await expect(connect(client)).rejects.toBeInstanceOf(Error);
  expect(client.connected).toBe(false);
}

async function stopServer(application: SkribblyApplication): Promise<void> {
  application.disposeSocketRuntime();
  await new Promise<void>((resolve) => application.io.close(() => resolve()));
  const index = applications.indexOf(application);
  if (index >= 0) applications.splice(index, 1);
}

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  for (const application of applications.splice(0)) {
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application.io.close(() => resolve()));
  }
});

describe("production-style Socket.IO origin policy and in-memory restart recovery", () => {
  it("enforces the exact allowlist for WebSocket and polling handshakes", async () => {
    const { url } = await startProductionServer();

    const deniedHttp = await fetch(url + "/health", {
      headers: { Origin: "https://untrusted.example" },
    });
    expect(deniedHttp.status).toBe(403);
    expect(deniedHttp.headers.get("access-control-allow-origin")).toBeNull();
    expect(deniedHttp.headers.get("cache-control")).toBe("no-store");

    const allowedWebSocket = makeClient(url, { origin: CLIENT_ORIGIN, transport: "websocket" });
    await connect(allowedWebSocket);
    expect(allowedWebSocket.connected).toBe(true);

    const allowedPolling = makeClient(url, { origin: CLIENT_ORIGIN, transport: "polling" });
    await connect(allowedPolling);
    expect(allowedPolling.connected).toBe(true);

    const rejectedWebSocket = makeClient(url, {
      origin: "https://untrusted.example",
      transport: "websocket",
    });
    await expectRejected(rejectedWebSocket);

    const rejectedPolling = makeClient(url, {
      origin: "https://untrusted.example",
      transport: "polling",
    });
    await expectRejected(rejectedPolling);

    const missingOrigin = makeClient(url, { transport: "websocket" });
    await expectRejected(missingOrigin);
  });

  it("returns sanitized client errors for malformed and oversized JSON bodies", async () => {
    const { url } = await startProductionServer();

    const malformed = await fetch(url + "/health/live", {
      method: "POST",
      headers: {
        Origin: CLIENT_ORIGIN,
        "Content-Type": "application/json",
      },
      body: "{not valid json",
    });
    expect(malformed.status).toBe(400);
    expect(malformed.headers.get("cache-control")).toBe("no-store");
    expect(await malformed.json()).toEqual({
      error: {
        code: "BAD_REQUEST",
        message: "The request could not be processed.",
      },
    });

    const oversized = await fetch(url + "/health/live", {
      method: "POST",
      headers: {
        Origin: CLIENT_ORIGIN,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ data: "x".repeat(40_000) }),
    });
    expect(oversized.status).toBe(413);
    expect(oversized.headers.get("cache-control")).toBe("no-store");
    expect(await oversized.json()).toEqual({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "The request payload is too large.",
      },
    });
  });

  it("announces a graceful restart before readiness is withdrawn from new clients", async () => {
    let ready = true;
    const { application, url } = await startProductionServer(200, () => ready);
    const activeClient = makeClient(url, { origin: CLIENT_ORIGIN });
    await connect(activeClient);

    const restartNotice = new Promise<{ retryAfterMs: number }>((resolve) => {
      activeClient.once("server:restarting", resolve);
    });
    ready = false;
    application.announceRestarting(2_500);

    await expect(restartNotice).resolves.toEqual({ retryAfterMs: 2_500 });
    expect((await fetch(url + "/health/ready")).status).toBe(503);

    const lateClient = makeClient(url, { origin: CLIENT_ORIGIN });
    await expectRejected(lateClient);
    expect(activeClient.connected).toBe(true);
  });

  it("rejects new connections at the configured ceiling without dropping active players", async () => {
    const { url } = await startProductionServer(1);
    const activeClient = makeClient(url, { origin: CLIENT_ORIGIN });
    await connect(activeClient);
    expect(activeClient.connected).toBe(true);

    const excessClient = makeClient(url, { origin: CLIENT_ORIGIN });
    await expectRejected(excessClient);

    expect(activeClient.connected).toBe(true);
  });

  it("expires a saved room token when a replacement process has no in-memory session", async () => {
    const first = await startProductionServer();
    const host = makeClient(first.url, { origin: CLIENT_ORIGIN });
    await connect(host);

    const created = await host.timeout(3_000).emitWithAck("room:create", {
      profile: { nickname: "RestartHost", avatarId: "sunny", language: "en" },
    });
    expect(created.ok).toBe(true);
    if (!created.ok || !created.sessionToken) {
      throw new Error("The test room did not return its session token.");
    }

    const expiredSessionToken = created.sessionToken;
    host.disconnect();
    await stopServer(first.application);

    // A fresh application instance models the new process after a backend restart:
    // its RoomManager has no mapping for the token issued by the old process.
    const replacement = await startProductionServer();
    const restoredClient = makeClient(replacement.url, {
      origin: CLIENT_ORIGIN,
      sessionToken: expiredSessionToken,
    });
    const expired = new Promise<{ reason: string }>((resolve) => {
      restoredClient.once("room:session:expired", resolve);
    });

    await connect(restoredClient);
    await expect(expired).resolves.toMatchObject({
      reason: expect.stringContaining("session is no longer available"),
    });
    expect(restoredClient.connected).toBe(true);
  });
});
