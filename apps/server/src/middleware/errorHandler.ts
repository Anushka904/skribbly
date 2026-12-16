import type { ErrorRequestHandler, RequestHandler } from "express";
import { log } from "../utils/logger.js";

export const notFoundHandler: RequestHandler = (_request, response) => {
  response.status(404).json({ error: { code: "NOT_FOUND", message: "The requested resource was not found." } });
};

export const errorHandler: ErrorRequestHandler = (error, _request, response, _next) => {
  const errorName = error instanceof Error ? error.name : "UnknownError";
  const candidateStatus = error && typeof error === "object" && "status" in error
    ? error.status
    : undefined;
  const statusCode = typeof candidateStatus === "number"
    && Number.isInteger(candidateStatus)
    && candidateStatus >= 400
    && candidateStatus <= 599
    ? candidateStatus
    : 500;

  log("error", "http.request.failed", { errorName, statusCode });
  response.status(statusCode).json({
    error: {
      code: statusCode === 403 ? "FORBIDDEN" : "INTERNAL_SERVER_ERROR",
      message: statusCode === 403
        ? "This origin is not allowed to access Skribbly."
        : "An unexpected server error occurred.",
    },
  });
};
