import axios from "axios";

const FALLBACK = "The environment variables request failed.";

export function errorText(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data: unknown = error.response?.data;
    if (typeof data === "string" && data.trim()) return data;
    if (data && typeof data === "object") {
      const { message } = data as { message?: unknown };
      if (typeof message === "string" && message.trim()) return message;
    }
    return error.message || FALLBACK;
  }
  if (error instanceof Error && error.message.trim()) return error.message;
  return FALLBACK;
}
