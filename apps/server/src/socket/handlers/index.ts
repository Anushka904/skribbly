import type { Server } from "socket.io";
import type { ClientToServerEvents, ServerToClientEvents } from "@skribbly/contracts";
import { registerPingHandler } from "./pingHandler.js";

type SkribblyServer = Server<ClientToServerEvents, ServerToClientEvents>;

export function registerSocketHandlers(io: SkribblyServer): void {
  io.on("connection", (socket) => {
    console.info("[socket] Client connected:", socket.id);
    registerPingHandler(socket);

    socket.on("disconnect", (reason) => {
      console.info("[socket] Client disconnected:", socket.id, reason);
    });
  });
}
