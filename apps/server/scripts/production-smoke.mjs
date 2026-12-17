import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { createServer } from "node:net";
import { clearTimeout, setTimeout } from "node:timers";
import { fileURLToPath, URL } from "node:url";
import path from "node:path";
import { io as createSocketClient } from "socket.io-client";

const serverRoot = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const repositoryRoot = path.resolve(serverRoot, "../..");
const clientOrigin = "https://smoke.skribbly.dev";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function reservePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not reserve a local port.");
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return address.port;
}

function launch(command, args, options) {
  const child = spawn(command, args, {
    detached: process.platform !== "win32",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  child.outputTail = "";
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => {
      child.outputTail = (child.outputTail + chunk.toString()).slice(-3_000);
    });
  }
  return child;
}

async function waitForHttp(url, child, label, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "not responding";
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(label + " exited early: " + child.outputTail);
    try {
      const response = await globalThis.fetch(url, { cache: "no-store" });
      if (response.ok) return response;
      lastError = "HTTP " + response.status;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await delay(150);
  }
  throw new Error(label + " did not become ready: " + lastError + ". " + child.outputTail);
}

function waitForEvent(socket, eventName, timeoutMs = 7_000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for Socket.IO event: " + eventName));
    }, timeoutMs);
    const listener = (payload) => {
      cleanup();
      resolve(payload);
    };
    function cleanup() {
      clearTimeout(timer);
      socket.off(eventName, listener);
    }
    socket.on(eventName, listener);
  });
}

function waitForAnyEvent(sockets, eventName, timeoutMs = 12_000) {
  return new Promise((resolve, reject) => {
    const listeners = [];
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Timed out waiting for event: " + eventName));
    }, timeoutMs);
    function cleanup() {
      clearTimeout(timer);
      for (const [socket, listener] of listeners) socket.off(eventName, listener);
    }
    for (const socket of sockets) {
      const listener = (payload) => {
        cleanup();
        resolve({ socket, payload });
      };
      listeners.push([socket, listener]);
      socket.on(eventName, listener);
    }
  });
}

async function connectClient(url, transport, sessionToken) {
  const socket = createSocketClient(url, {
    autoConnect: false,
    reconnection: false,
    timeout: 5_000,
    transports: [transport],
    extraHeaders: { Origin: clientOrigin },
    ...(sessionToken ? { auth: { sessionToken } } : {}),
  });
  await new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off("connect", onConnect);
      socket.off("connect_error", onError);
    };
    const onConnect = () => { cleanup(); resolve(); };
    const onError = (error) => { cleanup(); reject(error); };
    socket.once("connect", onConnect);
    socket.once("connect_error", onError);
    socket.connect();
  });
  return socket;
}

async function ack(socket, eventName, payload) {
  return payload === undefined
    ? socket.timeout(6_000).emitWithAck(eventName)
    : socket.timeout(6_000).emitWithAck(eventName, payload);
}

function signalProcessGroup(child, signal) {
  if (!child || child.pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, signal);
      return;
    } catch {
      // Fall back to signalling the direct child if the group is already gone.
    }
  }
  child.kill(signal);
}

async function stopChild(child, label, allowSigterm = false) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exit = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signalProcessGroup(child, "SIGKILL");
      reject(new Error(label + " did not exit after SIGTERM; its process group was force-stopped. " + child.outputTail));
    }, 12_000);
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  signalProcessGroup(child, "SIGTERM");
  const result = await exit;
  // Node tools sometimes translate a handled POSIX SIGTERM into the
  // conventional 128 + signal exit code (143) instead of exposing signalCode.
  const expectedTermination = allowSigterm && (
    result.signal === "SIGTERM"
    || (process.platform !== "win32" && result.code === 128 + 15)
  );
  if (result.code !== 0 && !expectedTermination) {
    throw new Error(label + " exited unexpectedly: " + JSON.stringify(result) + ". " + child.outputTail);
  }
}

function startBackend(port) {
  return launch(process.execPath, ["dist/index.js"], {
    cwd: serverRoot,
    env: {
      ...process.env,
      NODE_ENV: "production",
      HOST: "0.0.0.0",
      PORT: String(port),
      CLIENT_ORIGIN: clientOrigin,
      GAME_ROUND_RESULTS_MS: "100",
      GAME_DRAWER_RECONNECT_GRACE_MS: "1000",
      GAME_DRAWING_DURATION_OVERRIDE_MS: "0",
      SOCKET_MAX_CONNECTIONS: "10",
    },
  });
}

async function runTurn(drawer, guesser, options, gameId, players, nextEvent) {
  const leaks = [];
  const privateWordPromise = waitForEvent(drawer, "game:word:private");
  const leakListener = (payload) => leaks.push(payload);
  guesser.on("game:word:private", leakListener);

  const selected = await ack(drawer, "game:word:choose", {
    gameId, word: options.choices[0], expectedStateVersion: options.stateVersion,
  });
  assert.equal(selected.ok, true);
  const privateWord = await privateWordPromise;
  await delay(40);
  guesser.off("game:word:private", leakListener);
  assert.equal(leaks.length, 0, "The private word must not be broadcast to the other player.");

  const strokeId = randomUUID();
  const strokeEvent = waitForEvent(guesser, "drawing:stroke");
  const pointsEvent = waitForEvent(guesser, "drawing:stroke:points");
  const endEvent = waitForEvent(guesser, "drawing:stroke:end");
  const started = await ack(drawer, "drawing:stroke:start", {
    gameId, stateVersion: selected.snapshot.stateVersion, strokeId,
    tool: "brush", color: "#34332F", width: 0.01,
    point: { x: 0.1, y: 0.15, pressure: 0.5 },
  });
  assert.equal(started.ok, true);
  assert.equal((await strokeEvent).stroke.id, strokeId);

  const points = await ack(drawer, "drawing:stroke:points", {
    gameId, stateVersion: selected.snapshot.stateVersion, strokeId,
    batchIndex: 0, points: [{ x: 0.2, y: 0.25 }, { x: 0.3, y: 0.4 }],
  });
  assert.equal(points.ok, true);
  assert.equal((await pointsEvent).points.length, 2);

  const ended = await ack(drawer, "drawing:stroke:end", {
    gameId, stateVersion: selected.snapshot.stateVersion, strokeId,
  });
  assert.equal(ended.ok, true);
  assert.equal((await endEvent).strokeId, strokeId);

  const undoEvent = waitForEvent(guesser, "drawing:undo");
  const undone = await ack(drawer, "drawing:undo", {
    gameId, stateVersion: selected.snapshot.stateVersion,
  });
  assert.equal(undone.ok, true);
  assert.equal((await undoEvent).targetStrokeId, strokeId);

  const eraserId = randomUUID();
  const eraserStartEvent = waitForEvent(guesser, "drawing:stroke");
  const eraserEndEvent = waitForEvent(guesser, "drawing:stroke:end");
  const eraserStart = await ack(drawer, "drawing:stroke:start", {
    gameId, stateVersion: selected.snapshot.stateVersion, strokeId: eraserId,
    tool: "eraser", color: "#34332F", width: 0.02,
    point: { x: 0.5, y: 0.5 },
  });
  assert.equal(eraserStart.ok, true);
  assert.equal((await eraserStartEvent).stroke.tool, "eraser");
  const eraserEnd = await ack(drawer, "drawing:stroke:end", {
    gameId, stateVersion: selected.snapshot.stateVersion, strokeId: eraserId,
  });
  assert.equal(eraserEnd.ok, true);
  await eraserEndEvent;

  const clearEvent = waitForEvent(guesser, "drawing:clear");
  const cleared = await ack(drawer, "drawing:clear", {
    gameId, stateVersion: selected.snapshot.stateVersion,
  });
  assert.equal(cleared.ok, true);
  await clearEvent;

  const chatEvent = waitForEvent(drawer, "game:chat:message");
  const chat = await ack(guesser, "game:chat:send", {
    gameId, stateVersion: selected.snapshot.stateVersion, message: "I am thinking!",
  });
  assert.equal(chat.ok, true);
  await chatEvent;

  const correctEvent = waitForAnyEvent(players, "game:guess:correct");
  const nextOptions = nextEvent === "game:word:options"
    ? waitForAnyEvent(players, "game:word:options")
    : null;
  const finished = nextEvent === "game:finished"
    ? waitForAnyEvent(players, "game:finished")
    : null;
  const guess = await ack(guesser, "game:chat:send", {
    gameId, stateVersion: selected.snapshot.stateVersion, message: privateWord.word,
  });
  assert.equal(guess.ok, true, "The server should accept the correct guess and award points.");
  assert.equal(guess.kind, "correct");
  const correct = await correctEvent;
  assert.equal(correct.payload.points, guess.points);
  assert.equal(correct.payload.drawerPoints, 100);
  assert.ok(correct.payload.guessedCount >= 1);
  if (nextOptions) return { next: await nextOptions };
  if (finished) return { finished: await finished };
  return {};
}

async function playFullMatch(initialOptions, gameId, players) {
  let current = initialOptions;
  const drawerSequence = [];
  let finalSnapshot = null;

  // Two configured rounds with two players means four turns. The engine rotates
  // player order at the round boundary, so round two begins with round one's
  // second drawer; rotation is per round, not between every consecutive turn.
  for (let turn = 0; turn < 4; turn += 1) {
    const drawer = current.socket;
    drawerSequence.push(drawer);
    if (turn === 1) {
      assert.notEqual(drawerSequence[0], drawerSequence[1], "Both players should draw in round one.");
    } else if (turn === 2) {
      assert.equal(drawer, drawerSequence[1], "Round two should begin with the rotated player order.");
    } else if (turn === 3) {
      assert.equal(drawer, drawerSequence[0], "Both players should draw in round two.");
    }
    const guesser = drawer === players[0] ? players[1] : players[0];
    const result = await runTurn(
      drawer,
      guesser,
      current.payload,
      gameId,
      players,
      turn === 3 ? "game:finished" : "game:word:options",
    );

    if (turn === 3) {
      assert.ok(result.finished);
      finalSnapshot = result.finished.payload;
    } else {
      assert.ok(result.next);
      current = result.next;
    }
  }

  return finalSnapshot;
}

async function main() {
  const backendPort = await reservePort();
  const frontendPort = await reservePort();
  const backendUrl = "http://127.0.0.1:" + backendPort;
  const frontendUrl = "http://127.0.0.1:" + frontendPort;
  let backend = startBackend(backendPort);
  const viteCli = path.join(repositoryRoot, "apps", "web", "node_modules", "vite", "bin", "vite.js");
  const preview = launch(process.execPath, [
    viteCli,
    "preview",
    "--host", "127.0.0.1",
    "--port", String(frontendPort),
    "--strictPort",
  ], { cwd: path.join(repositoryRoot, "apps", "web"), env: process.env });
  let host;
  let guest;
  let restoredHost;
  let restartReconnectTimer = null;
  let cleanupFailure = null;

  try {
    await waitForHttp(backendUrl + "/health/ready", backend, "Built production backend");
    assert.equal((await globalThis.fetch(backendUrl + "/health/live")).status, 200);
    assert.equal((await globalThis.fetch(backendUrl + "/health")).status, 200);
    process.stdout.write("PASS: built backend liveness, readiness and compatibility health endpoint\n");

    const home = await waitForHttp(frontendUrl + "/", preview, "Built production frontend");
    const html = await home.text();
    assert.match(html, /<html/i);
    const scriptPath = html.match(/src="([^"]+\.js)"/)?.[1];
    assert.ok(scriptPath, "Frontend HTML must reference a bundled JavaScript asset.");
    const script = await globalThis.fetch(new URL(scriptPath, frontendUrl));
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type") || "", /javascript/i);
    const deepLink = await globalThis.fetch(frontendUrl + "/room/ABC234");
    assert.equal(deepLink.status, 200);
    assert.match(await deepLink.text(), /<html/i);
    process.stdout.write("PASS: built frontend, JavaScript asset and SPA invitation-route fallback\n");

    host = await connectClient(backendUrl, "websocket");
    guest = await connectClient(backendUrl, "polling");
    const created = await ack(host, "room:create", {
      profile: { nickname: "SmokeHost", avatarId: "sunny", language: "en" },
    });
    assert.equal(created.ok, true);
    assert.ok(created.sessionToken);
    assert.ok(created.room?.roomCode);
    const hostToken = created.sessionToken;
    const hostPlayerId = created.playerId;

    const joined = await ack(guest, "room:join", {
      roomCode: created.room.roomCode,
      profile: { nickname: "SmokeGuest", avatarId: "sunny", language: "en" },
    });
    assert.equal(joined.ok, true);
    assert.ok(joined.sessionToken);
    const guestPlayerId = joined.playerId;

    for (const socket of [host, guest]) {
      assert.equal((await ack(socket, "room:ready:set", { ready: true })).ok, true);
    }
    assert.equal((await ack(host, "room:settings:update", {
      settings: {
        rounds: 2, wordChoices: 3, hints: 2, gameMode: "combination",
        customWords: ["paperkite", "starfruit", "bluewhale"], customOnly: true,
      },
    })).ok, true);

    const optionsPromise = waitForAnyEvent([host, guest], "game:word:options");
    const started = await ack(host, "game:start");
    assert.equal(started.ok, true);
    const firstOptions = await optionsPromise;
    assert.equal(firstOptions.payload.gameId, started.snapshot.gameId);
    const playerIdFor = (socket) => socket === host ? hostPlayerId : guestPlayerId;
    assert.equal(playerIdFor(firstOptions.socket), started.snapshot.drawerPlayerId);

    const finalSnapshot = await playFullMatch(
      firstOptions,
      started.snapshot.gameId,
      [host, guest],
    );
    assert.equal(finalSnapshot.phase, "GAME_OVER");
    assert.equal(finalSnapshot.finalStandings.length, 2);
    assert.equal(finalSnapshot.finalStandings.every((entry) => Number.isSafeInteger(entry.score) && entry.score > 0), true);
    process.stdout.write("PASS: two-client authoritative match, private words, drawing sync, undo, eraser, clear, chat, guesses and final standings\n");

    const rematchOptionsPromise = waitForAnyEvent([host, guest], "game:word:options");
    const rematch = await ack(host, "game:reset", {
      gameId: started.snapshot.gameId,
      mode: "rematch",
    });
    assert.equal(rematch.ok, true);
    assert.equal(rematch.mode, "rematch");
    const rematchOptions = await rematchOptionsPromise;
    assert.equal(rematchOptions.payload.gameId, rematch.snapshot.gameId);
    const rematchFinalSnapshot = await playFullMatch(
      rematchOptions,
      rematch.snapshot.gameId,
      [host, guest],
    );
    assert.equal(rematchFinalSnapshot.phase, "GAME_OVER");
    process.stdout.write("PASS: host-authorized Play again creates a fresh authoritative game\n");

    const lobbyEvent = waitForEvent(guest, "game:lobby");
    const lobby = await ack(host, "game:reset", {
      gameId: rematch.snapshot.gameId,
      mode: "lobby",
    });
    assert.equal(lobby.ok, true);
    await lobbyEvent;
    assert.equal(lobby.mode, "lobby");
    process.stdout.write("PASS: host-authorized return to lobby\n");

    // Restart while a fresh match is active (word selection), not after the
    // previous match has been fully reset to lobby.
    for (const socket of [host, guest]) {
      assert.equal((await ack(socket, "room:ready:set", { ready: true })).ok, true);
    }
    const activeOptionsPromise = waitForAnyEvent([host, guest], "game:word:options");
    const activeGame = await ack(host, "game:start");
    assert.equal(activeGame.ok, true);
    assert.equal(activeGame.snapshot.phase, "WORD_SELECTION");
    const activeOptions = await activeOptionsPromise;
    assert.equal(activeOptions.payload.gameId, activeGame.snapshot.gameId);
    process.stdout.write("PASS: started a second active match for restart recovery\n");

    host.disconnect();
    restoredHost = createSocketClient(backendUrl, {
      autoConnect: false,
      reconnection: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 100,
      reconnectionDelayMax: 500,
      timeout: 5_000,
      transports: ["websocket"],
      extraHeaders: { Origin: clientOrigin },
      auth: { sessionToken: hostToken },
    });
    const reconnected = waitForEvent(restoredHost, "connect");
    const restoredRoom = waitForEvent(restoredHost, "room:snapshot");
    const restoredGame = waitForEvent(restoredHost, "game:snapshot");
    restoredHost.connect();
    await reconnected;
    assert.equal((await restoredRoom).roomCode, created.room.roomCode);
    const liveGameSnapshot = await restoredGame;
    assert.equal(liveGameSnapshot.gameId, activeGame.snapshot.gameId);
    assert.equal(liveGameSnapshot.phase, "WORD_SELECTION");
    process.stdout.write("PASS: live-process session restoration includes active game state\n");

    // Keep the restored client connected while the real process is replaced.
    // Socket.IO's own reconnect backoff must re-establish the transport; the
    // new process must reject the old process-local token and never send a stale snapshot.
    let staleRoomSnapshots = 0;
    restoredHost.on("room:snapshot", () => { staleRoomSnapshots += 1; });
    const expired = waitForEvent(restoredHost, "room:session:expired", 20_000);
    restoredHost.on("server:restarting", (payload) => {
      if (restartReconnectTimer) clearTimeout(restartReconnectTimer);
      const retryAfterMs = Math.max(500, Math.min(10_000, payload.retryAfterMs));
      restartReconnectTimer = setTimeout(() => {
        restartReconnectTimer = null;
        if (!restoredHost.connected) restoredHost.connect();
      }, retryAfterMs);
    });
    const restartStartedAt = Date.now();
    await stopChild(backend, "Built production backend");
    const gracefulShutdownMs = Date.now() - restartStartedAt;
    assert.ok(gracefulShutdownMs < 12_000, "SIGTERM should complete without waiting for reconnect-grace timers.");
    backend = null;
    backend = startBackend(backendPort);
    await waitForHttp(backendUrl + "/health/ready", backend, "Replacement production backend");
    assert.match((await expired).reason, /session is no longer available/i);
    assert.equal(restoredHost.connected, true);
    assert.equal(staleRoomSnapshots, 0, "A replacement process must not restore stale room state.");
    process.stdout.write("PASS: SIGTERM exits cleanly without waiting for player-expiry timers\n");
    process.stdout.write("PASS: automatic reconnect after real process restart expires stale in-memory room sessions\n");
  } finally {
    if (restartReconnectTimer) clearTimeout(restartReconnectTimer);
    for (const socket of [host, guest, restoredHost]) socket?.disconnect();

    for (const [child, label, allowSigterm] of [
      [backend, "Built production backend", false],
      [preview, "Built frontend preview", true],
    ]) {
      try {
        await stopChild(child, label, allowSigterm);
      } catch (error) {
        cleanupFailure ??= error;
      }
    }
  }
  if (cleanupFailure) throw cleanupFailure;
}

main().catch((error) => {
  process.stderr.write("Production smoke test failed: " + (error instanceof Error ? error.stack : String(error)) + "\n");
  process.exitCode = 1;
});
