import axios from "axios";
import type { SqlProblem } from "./types";

const CODES = ["sql", "notAllowed", "limit", "connection"];

function isProblem(value: unknown): value is SqlProblem {
  return (
    typeof value === "object" && value !== null
    && "code" in value && CODES.includes(value.code as string)
    && "message" in value && typeof value.message === "string"
  );
}

/** What went wrong, from any failed request. Without an answer from the sidecar, trying again can work. */
export function problemOf(error: unknown): SqlProblem {
  if (axios.isAxiosError(error) && isProblem(error.response?.data)) return error.response.data;
  return { code: "connection", message: error instanceof Error ? error.message : "The request failed." };
}

export function isGone(error: unknown): boolean {
  return axios.isAxiosError(error) && error.response?.status === 404;
}
