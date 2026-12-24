import { randomBytes, timingSafeEqual } from "node:crypto";
import type { ApprovalRequest } from "./approval.js";

/**
 * The desktop notification for an approval request. On packaged Windows builds it is a toast with Allow and Deny
 * buttons. Each button opens `dyno://approval?id=…&nonce=…&answer=allow|deny`, which Windows hands to the running
 * Dyno as a second launch. Clicking the toast itself opens the same link with `answer=open`, which brings the window
 * forward: Electron reports a button click as a click on the toast too, so the window cannot listen for clicks.
 * Any web page or app can open a `dyno://` link, so a link counts only when it carries the nonce minted for the
 * request on screen. The nonce exists only in the main process and the toast: it is never sent to the agent or the
 * renderer, and it answers once.
 */

const LINK_HOST = "approval";
const MAX_LINK_LENGTH = 2048;
const MAX_TITLE = 120;
const MAX_BODY = 160;
const MAX_REMOVES = 100;

export interface ApprovalNotice {
  close(): void;
}

export type ApprovalAnswer = "allow" | "deny" | "open";

export interface ApprovalLink {
  id: string;
  nonce: string;
  answer: ApprovalAnswer;
}

/** Escapes text for an XML attribute or element. */
export function escapeXml(text: string): string {
  return text.replace(/[<>&"']/g, (char) =>
    char === "<" ? "&lt;" : char === ">" ? "&gt;" : char === "&" ? "&amp;" : char === '"' ? "&quot;" : "&apos;",
  );
}

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
}

/** The notification's text, worded like the in-app approval dialog. */
export function approvalNotificationText(request: ApprovalRequest): { title: string; body: string; warning?: string } {
  return {
    title: clip(`An agent wants to ${request.summary}`, MAX_TITLE),
    body: clip(`Connection: ${request.connection} · ${request.title}`, MAX_BODY),
    warning:
      request.effect === "destructive"
        ? `Removes ${clip(request.removes ?? "data", MAX_REMOVES)}. Cannot be undone.`
        : undefined,
  };
}

export function approvalLink(link: ApprovalLink): string {
  const query = new URLSearchParams({ id: link.id, nonce: link.nonce, answer: link.answer });
  return `dyno://${LINK_HOST}?${query.toString()}`;
}

/** Reads `dyno://approval?id=…&nonce=…&answer=allow|deny|open`. Returns null for anything else. */
export function parseApprovalLink(raw: unknown): ApprovalLink | null {
  if (typeof raw !== "string" || raw.length > MAX_LINK_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "dyno:" || url.host !== LINK_HOST || url.username || url.password || url.hash) return null;
  // Windows may add a slash after the host.
  if (url.pathname !== "" && url.pathname !== "/") return null;
  const keys = [...url.searchParams.keys()].sort();
  if (keys.join(",") !== "answer,id,nonce") return null;
  const id = url.searchParams.get("id") ?? "";
  const nonce = url.searchParams.get("nonce") ?? "";
  const answer = url.searchParams.get("answer");
  if (!id || id.length > 100 || !nonce || nonce.length > 100) return null;
  if (answer !== "allow" && answer !== "deny" && answer !== "open") return null;
  return { id, nonce, answer };
}

/** Whether a `dyno:` link is an approval link, valid or not, so it is not handed to other link handlers. */
export function isApprovalLink(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  try {
    const url = new URL(raw);
    return url.protocol === "dyno:" && url.host === LINK_HOST;
  } catch {
    return false;
  }
}

/** The Windows toast: the request's text, plus Allow and Deny buttons. The toast and its buttons open approval links. */
export function approvalToastXml(request: ApprovalRequest, nonce: string): string {
  const text = approvalNotificationText(request);
  const lines = [text.title, text.body, text.warning].filter((line): line is string => Boolean(line));
  const link = (answer: ApprovalAnswer) => escapeXml(approvalLink({ id: request.id, nonce, answer }));
  const button = (label: string, answer: ApprovalAnswer) =>
    `<action content="${label}" activationType="protocol" arguments="${link(answer)}"/>`;
  return [
    `<toast duration="long" activationType="protocol" launch="${link("open")}">`,
    `<visual><binding template="ToastGeneric">`,
    ...lines.map((line) => `<text>${escapeXml(line)}</text>`),
    `</binding></visual>`,
    `<actions>${button("Allow", "allow")}${button("Deny", "deny")}</actions>`,
    `</toast>`,
  ].join("");
}

export interface ApprovalNotifierDeps {
  /** Whether toast buttons can reach Dyno: packaged Windows builds, where `dyno://` is registered. */
  actions: boolean;
  /**
   * Shows a notification. `toastXml` replaces the title and body when set. Clicking the notification calls `onClick`
   * when given; a toast has none, because its clicks arrive as links.
   */
  show(options: { title: string; body: string; toastXml?: string }, onClick?: () => void): ApprovalNotice;
  /** Answers the request, as the in-app dialog does. */
  respond(id: string, allow: boolean): void;
  newNonce?: () => string;
}

/** Shows approval notifications and answers the approval links their buttons open. */
export function createApprovalNotifier(deps: ApprovalNotifierDeps) {
  const newNonce = deps.newNonce ?? (() => randomBytes(32).toString("base64url"));
  // The one request whose toast can answer. A newer notification replaces it.
  let live: { id: string; nonce: string; onClick: () => void } | null = null;

  function notify(request: ApprovalRequest, onClick: () => void): ApprovalNotice {
    if (!deps.actions) {
      const text = approvalNotificationText(request);
      live = null;
      return deps.show({ title: text.title, body: [text.body, text.warning].filter(Boolean).join("\n") }, onClick);
    }
    const nonce = newNonce();
    const entry = { id: request.id, nonce, onClick };
    live = entry;
    const text = approvalNotificationText(request);
    const notice = deps.show({ title: text.title, body: text.body, toastXml: approvalToastXml(request, nonce) });
    return {
      close() {
        if (live === entry) live = null;
        notice.close();
      },
    };
  }

  /** Handles a `dyno://approval` link. Returns false for any other link. */
  function handleLink(raw: unknown): boolean {
    if (!isApprovalLink(raw)) return false;
    const link = parseApprovalLink(raw);
    if (!link || !live || live.id !== link.id || !sameText(live.nonce, link.nonce)) return true;
    if (link.answer === "open") {
      live.onClick();
      return true;
    }
    live = null;
    deps.respond(link.id, link.answer === "allow");
    return true;
  }

  return { notify, handleLink };
}

export type ApprovalNotifier = ReturnType<typeof createApprovalNotifier>;

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}
