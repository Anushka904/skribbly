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

  beforeAll(async () => {
    application = createApplicationServer({
      clientOrigin: "http://localhost:5173",
      allowDevelopmentLanOrigins: true,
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
  });
});
