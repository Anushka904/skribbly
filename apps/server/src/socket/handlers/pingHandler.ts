import type { Socket } from "socket.io";
import {
  pingRequestSchema,
  type ClientToServerEvents,
  type ServerToClientEvents,
} from "@skribbly/contracts";

type SkribblyClient = Socket<ClientToServerEvents, ServerToClientEvents>;

export function registerPingHandler(socket: SkribblyClient): void {
  socket.on("ping", (payload) => {
    const parsed = pingRequestSchema.safeParse(payload);
    if (!parsed.success) {
      socket.emit("server:error", {
        code: "INVALID_PAYLOAD",
        message: "The ping payload did not match the expected contract.",
      });
      return;
    }

    socket.emit("pong", {
      nonce: parsed.data.nonce,
      clientSentAt: parsed.data.clientSentAt,
      serverTime: Date.now(),
    });
  });
}
