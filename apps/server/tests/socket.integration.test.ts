import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createSocketClient, type Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  PongResponse,
  ServerToClientEvents,
} from "@skribbly/contracts";
import { createApplicationServer, type SkribblyApplication } from "../src/app.js";

type TestClient = Socket<ServerToClientEvents, ClientToServerEvents>;

describe("HTTP and Socket.IO foundation", () => {
  let application: SkribblyApplication;
  let client: TestClient | undefined;
  let serverUrl: string;
  let ready = true;

  beforeAll(async () => {
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      allowDevelopmentLanOrigins: true,
      isReady: () => ready,
      eventRateLimits: { windowMs: 1_000, maxEventsPerWindow: 1 },
    });
    await new Promise<void>((resolve, reject) => {
      application.httpServer.once("error", reject);
      application.httpServer.listen(0, "127.0.0.1", resolve);
    });

    const address = application.httpServer.address();
    if (!address || typeof address === "string") {
      throw new Error("The integration test server did not expose a TCP port.");
    }
    serverUrl = "http://127.0.0.1:" + address.port;
    client = createSocketClient(serverUrl, {
      transports: ["websocket"],
      reconnection: false,
    }) as TestClient;

    await new Promise<void>((resolve, reject) => {
      client?.once("connect", () => resolve());
      client?.once("connect_error", reject);
    });
  });

  afterAll(async () => {
    client?.disconnect();
    await new Promise<void>((resolve) => {
      application.io.close(() => resolve());
    });
  });

  it("serves a healthy HTTP status", async () => {
    const response = await fetch(serverUrl + "/health");
    const body: { status: string; service: string; timestamp: number } = await response.json();

    expect(response.status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.service).toBe("skribbly-server");
    expect(body.timestamp).toEqual(expect.any(Number));
  });

  it("separates liveness from readiness while the process is shutting down", async () => {
    expect((await fetch(serverUrl + "/health/live")).status).toBe(200);
    expect((await fetch(serverUrl + "/health/ready")).status).toBe(200);
    ready = false;
    const readiness = await fetch(serverUrl + "/health/ready");
    const liveness = await fetch(serverUrl + "/health/live");
    expect(readiness.status).toBe(503);
    expect(await readiness.json()).toMatchObject({ status: "not_ready" });
    expect(liveness.status).toBe(200);
    ready = true;
  });

  it("sets baseline security headers and disables health caching", async () => {
    const response = await fetch(serverUrl + "/health");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin-when-cross-origin");
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("allows a private-LAN Vite origin in development", async () => {
    const origin = "http://10.252.161.219:5173";
    const response = await fetch(serverUrl + "/health", {
      headers: { Origin: origin },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(origin);
  });

  it("accepts a typed ping and returns a matching pong", async () => {
    if (!client) throw new Error("Socket client was not initialized.");
    const payload = { clientSentAt: Date.now(), nonce: "phase-one-integration-check" };

    const pong = new Promise<PongResponse>((resolve) => {
      client?.once("pong", resolve);
    });
    client.emit("ping", payload);

    const response = await pong;
    expect(response.nonce).toBe(payload.nonce);
    expect(response.clientSentAt).toBe(payload.clientSentAt);
    expect(response.serverTime).toEqual(expect.any(Number));

    const limited = new Promise<{ code: string }>((resolve) => {
      client?.once("server:error", resolve);
    });
    client.emit("ping", {
      clientSentAt: Date.now(),
      nonce: "rate-limited-ping",
    });
    expect(await limited).toMatchObject({ code: "RATE_LIMITED" });

    // A rejected event must not tear down an otherwise healthy Socket.IO session.
    expect(client.connected).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 1_050));

    const recoveredPong = new Promise<PongResponse>((resolve) => {
      client?.once("pong", resolve);
    });
    const retryPayload = {
      clientSentAt: Date.now(),
      nonce: "ping-after-rate-window",
    };
    client.emit("ping", retryPayload);
    expect(await recoveredPong).toMatchObject({
      nonce: retryPayload.nonce,
      clientSentAt: retryPayload.clientSentAt,
    });
    expect(client.connected).toBe(true);
  });
});
