import axios from "axios";

/** Readable text from a sidecar error: `{ message }`, `{ error }` or a plain string body. */
export function toBulkDataUpdaterError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data;
    if (typeof data === "string" && data.trim()) return data;
    if (data && typeof data === "object") {
      for (const key of ["message", "error"] as const) {
        const text = (data as Record<string, unknown>)[key];
        if (typeof text === "string" && text.trim()) return text;
      }
    }
  }

  if (error instanceof Error && error.message.trim()) return error.message;
  return "The request failed.";
}
