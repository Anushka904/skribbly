import { z } from "zod";

export const pingRequestSchema = z.object({
  clientSentAt: z.number().int().nonnegative(),
  nonce: z.string().min(1).max(64),
}).strict();

export const pongResponseSchema = z.object({
  clientSentAt: z.number().int().nonnegative(),
  nonce: z.string().min(1).max(64),
  serverTime: z.number().int().nonnegative(),
}).strict();

export const errorPayloadSchema = z.object({
  code: z.string().min(1),
  message: z.string().min(1),
}).strict();

export type PingRequest = z.infer<typeof pingRequestSchema>;
export type PongResponse = z.infer<typeof pongResponseSchema>;
export type ErrorPayload = z.infer<typeof errorPayloadSchema>;

export interface ApiError {
  code: string;
  message: string;
}

export interface ApiResponse<TData> {
  data: TData;
  error: null;
}

export interface ApiErrorResponse {
  data: null;
  error: ApiError;
}

export interface ClientToServerEvents {
  ping: (payload: PingRequest) => void;
}

export interface ServerToClientEvents {
  pong: (payload: PongResponse) => void;
  "server:error": (payload: ErrorPayload) => void;
}
