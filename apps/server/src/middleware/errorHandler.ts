import type { ErrorRequestHandler, RequestHandler } from "express";
import { log } from "../utils/logger.js";
export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
};
export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  log("error", "http.request.failed", { errorName });
  response.status(500).json({ error: { code: "INTERNAL_SERVER_ERROR", message: "An unexpected server error occurred." } });
};
