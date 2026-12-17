import { afterEach, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const CLIENT_ORIGIN = "https://skribbly-preview.example";
const SOCKET_PATH = "/api/socket-io/socket.io";
const applications: SkribblyApplication[] = [];
const clients: TestSocket[] = [];

async function startServer(): Promise<{ application: SkribblyApplication; url: string }> {
  const application = createApplicationServer({
    clientOrigin: CLIENT_ORIGIN,
    production: true,
    socketPath: SOCKET_PATH,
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
    throw new Error("The Vercel-path integration server did not expose a TCP port.");
  }

  return { application, url: "http://127.0.0.1:" + address.port };
}

function makeClient(url: string, origin = CLIENT_ORIGIN): TestSocket {
  const client = createClient(url, {
    autoConnect: false,
    path: SOCKET_PATH,
    transports: ["websocket"],
    reconnection: false,
    timeout: 2_000,
    extraHeaders: { Origin: origin },
  }) as TestSocket;
  clients.push(client);
  return client;
}

async function connect(client: TestSocket): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    client.once("connect", resolve);
    client.once("connect_error", reject);
    client.connect();
  });
}

afterEach(async () => {
  for (const client of clients.splice(0)) client.disconnect();
  for (const application of applications.splice(0)) {
    application.disposeSocketRuntime();
    await new Promise<void>((resolve) => application.io.close(() => resolve()));
  }
});

describe("Vercel Services HTTP and Socket.IO routing", () => {
  it("serves health checks under /api while preserving local health routes", async () => {
    const { url } = await startServer();

    const apiHealth = await fetch(url + "/api/health");
    const localHealth = await fetch(url + "/health");
    const apiLiveness = await fetch(url + "/api/health/live");
    const apiReadiness = await fetch(url + "/api/health/ready");

    expect(apiHealth.status).toBe(200);
    expect(localHealth.status).toBe(200);
    expect(apiLiveness.status).toBe(200);
    expect(apiReadiness.status).toBe(200);
    await expect(apiHealth.json()).resolves.toMatchObject({
      status: "ok",
      service: "skribbly-server",
    });
  });

  it("accepts Socket.IO WebSocket upgrades at the Vercel public path", async () => {
    const { url } = await startServer();
    const client = makeClient(url);

    await connect(client);

    expect(client.connected).toBe(true);
    const pong = new Promise<{ nonce: string }>((resolve) => {
      client.once("pong", resolve);
    });
    client.emit("ping", { clientSentAt: Date.now(), nonce: "vercel-path-test" });
    await expect(pong).resolves.toMatchObject({ nonce: "vercel-path-test" });
  });

  it("rejects an untrusted WebSocket origin on the Vercel path", async () => {
    const { url } = await startServer();
    const client = makeClient(url, "https://untrusted.example");

    await expect(connect(client)).rejects.toBeInstanceOf(Error);
    expect(client.connected).toBe(false);
  });
});
