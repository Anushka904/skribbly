import type { ErrorRequestHandler, RequestHandler } from "express";
import { logEvent } from "../utils/logger.js";

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({
    error: {
      code: "NOT_FOUND",
      message: "The requested resource was not found.",
    },
  });
};

interface HttpErrorLike {
  status?: number;
  statusCode?: number;
  type?: string;
  name?: string;
}

export const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
  const candidate = error && typeof error === "object" ? error as HttpErrorLike : {};
  const status = candidate.statusCode ?? candidate.status;
  const type = candidate.type;

  if (type === "entity.too.large" || status === 413) {
    response.status(413).json({
      error: { code: "PAYLOAD_TOO_LARGE", message: "The request body is too large." },
    });
    return;
  }

  if (type === "entity.parse.failed" || status === 400) {
    response.status(400).json({
      error: { code: "INVALID_REQUEST", message: "The request body is invalid." },
    });
    return;
  }

  if (status === 403) {
    response.status(403).json({
      error: { code: "ORIGIN_NOT_ALLOWED", message: "This origin is not allowed." },
    });
    return;
  }

  logEvent("error", "http.unhandled_error", {
    errorName: typeof candidate.name === "string" ? candidate.name : "UnknownError",
  });
  response.status(500).json({
    error: {
      code: "INTERNAL_SERVER_ERROR",
      message: "An unexpected server error occurred.",
    },
  });
};
