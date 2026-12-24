import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApprovalGate, type ApprovalRequest } from "../../../src/electron/mcp/approval";
import {
  approvalLink,
  approvalNotificationText,
  approvalToastXml,
  createApprovalNotifier,
  escapeXml,
  isApprovalLink,
  parseApprovalLink,
} from "../../../src/electron/mcp/approvalNotification";
import { createApprovalWindow } from "../../../src/electron/mcp/approvalWindow";
import { parseDeepLink } from "../../../src/electron/deepLink";

const REQUEST: ApprovalRequest = {
  id: "r1",
  tool: "records_write",
  title: "Write records",
  connection: "Contoso · Dev",
  effect: "change",
  summary: "update 2 accounts",
  args: {},
};

describe("approval notification text", () => {
  it("matches the dialog wording", () => {
    expect(approvalNotificationText(REQUEST)).toEqual({
      title: "An agent wants to update 2 accounts",
      body: "Connection: Contoso · Dev · Write records",
      warning: undefined,
    });
  });

  it("warns about destructive requests", () => {
    const text = approvalNotificationText({ ...REQUEST, effect: "destructive", removes: "table new_project" });
    expect(text.warning).toBe("Removes table new_project. Cannot be undone.");
  });

  it("cuts long text to fit", () => {
    const text = approvalNotificationText({ ...REQUEST, summary: "x".repeat(500) });
    expect(text.title.length).toBeLessThanOrEqual(120);
    expect(text.title.endsWith("…")).toBe(true);
  });
});

describe("approval toast XML", () => {
  it("escapes agent-written text", () => {
    expect(escapeXml(`<a & "b" 'c'>`)).toBe("&lt;a &amp; &quot;b&quot; &apos;c&apos;&gt;");
    const xml = approvalToastXml(
      {
        ...REQUEST,
        effect: "destructive",
        summary: `delete <b>"all"</b> & 'more'`,
        connection: "A&B <prod>",
        title: `T"itle`,
        removes: `<x>&"y"`,
      },
      "n0nce",
    );
    expect(xml).toContain(
      "<text>An agent wants to delete &lt;b&gt;&quot;all&quot;&lt;/b&gt; &amp; &apos;more&apos;</text>",
    );
    expect(xml).toContain("<text>Connection: A&amp;B &lt;prod&gt; · T&quot;itle</text>");
    expect(xml).toContain("<text>Removes &lt;x&gt;&amp;&quot;y&quot;. Cannot be undone.</text>");
    // Only the toast's own elements remain once the text is escaped.
    const tags = [...xml.matchAll(/<\/?([a-z]+)/gi)].map((m) => m[1]);
    expect(new Set(tags)).toEqual(new Set(["toast", "visual", "binding", "text", "actions", "action"]));
  });

  it("has Allow and Deny buttons that open approval links, and opens Dyno when the toast is clicked", () => {
    const xml = approvalToastXml(REQUEST, "n0nce");
    const open = approvalLink({ id: "r1", nonce: "n0nce", answer: "open" });
    expect(xml).toContain(`<toast duration="long" activationType="protocol" launch="${escapeXml(open)}">`);
    const allow = approvalLink({ id: "r1", nonce: "n0nce", answer: "allow" });
    const deny = approvalLink({ id: "r1", nonce: "n0nce", answer: "deny" });
    expect(xml).toContain(`<action content="Allow" activationType="protocol" arguments="${escapeXml(allow)}"/>`);
    expect(xml).toContain(`<action content="Deny" activationType="protocol" arguments="${escapeXml(deny)}"/>`);
  });
});

describe("approval links", () => {
  it("round-trips", () => {
    for (const answer of ["allow", "deny", "open"] as const) {
      const link = { id: "1b4e28ba-2fa1-11d2-883f-0016d3cca427", nonce: "abc_-123", answer };
      expect(parseApprovalLink(approvalLink(link))).toEqual(link);
    }
    expect(parseApprovalLink("dyno://approval/?id=a&nonce=b&answer=deny")).toEqual({
      id: "a",
      nonce: "b",
      answer: "deny",
    });
  });

  it.each([
    "dyno://approval?id=a&nonce=b",
    "dyno://approval?id=a&nonce=b&answer=yes",
    "dyno://approval?id=a&nonce=b&answer=allow&extra=1",
    "dyno://approval?id=&nonce=b&answer=allow",
    "dyno://approval?id=a&nonce=&answer=allow",
    "dyno://approval/x?id=a&nonce=b&answer=allow",
    "dyno://approval?id=a&nonce=b&answer=allow#h",
    "https://approval?id=a&nonce=b&answer=allow",
    "dyno://open?id=a&nonce=b&answer=allow",
    `dyno://approval?id=${"a".repeat(101)}&nonce=b&answer=allow`,
    42,
  ])("rejects %s", (raw) => {
    expect(parseApprovalLink(raw)).toBeNull();
  });

  it("is told apart from other dyno links, which ignore it", () => {
    const link = approvalLink({ id: "a", nonce: "b", answer: "allow" });
    expect(isApprovalLink(link)).toBe(true);
    expect(isApprovalLink("dyno://approval?junk")).toBe(true);
    expect(isApprovalLink("dyno://open?org=https://x.crm.dynamics.com&table=account")).toBe(false);
    expect(parseDeepLink(link)).toBeNull();
  });
});

function notifierSetup(actions: boolean) {
  const shown: Array<{ title: string; body: string; toastXml?: string }> = [];
  const respond = vi.fn();
  let n = 0;
  const notifier = createApprovalNotifier({
    actions,
    show: (options) => {
      shown.push(options);
      return { close: () => undefined };
    },
    respond,
    newNonce: () => `nonce-${++n}`,
  });
  return { notifier, shown, respond };
}

describe("approval notifier", () => {
  it("shows a plain notification with the request's text when buttons cannot reach Dyno", () => {
    const { notifier, shown, respond } = notifierSetup(false);
    notifier.notify({ ...REQUEST, effect: "destructive", removes: "1 record" }, () => undefined);
    expect(shown).toEqual([
      {
        title: "An agent wants to update 2 accounts",
        body: "Connection: Contoso · Dev · Write records\nRemoves 1 record. Cannot be undone.",
      },
    ]);
    expect(notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "allow" }))).toBe(true);
    expect(respond).not.toHaveBeenCalled();
  });

  it("shows a toast whose buttons answer with the request's nonce", () => {
    const { notifier, shown, respond } = notifierSetup(true);
    notifier.notify(REQUEST, () => undefined);
    expect(shown[0].toastXml).toContain("nonce=nonce-1");
    expect(notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "allow" }))).toBe(true);
    expect(respond).toHaveBeenCalledWith("r1", true);
  });

  it("brings the window forward from the toast's own link, and leaves no click handler on the toast", () => {
    const shows: Array<(() => void) | undefined> = [];
    const respond = vi.fn();
    const notifier = createApprovalNotifier({
      actions: true,
      show: (_options, onClick) => {
        shows.push(onClick);
        return { close: () => undefined };
      },
      respond,
      newNonce: () => "nonce-1",
    });
    const onClick = vi.fn();
    notifier.notify(REQUEST, onClick);
    expect(shows).toEqual([undefined]);
    notifier.handleLink(approvalLink({ id: "r1", nonce: "guess", answer: "open" }));
    expect(onClick).not.toHaveBeenCalled();
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "open" }));
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "open" }));
    expect(onClick).toHaveBeenCalledTimes(2);
    // Opening does not use up the answer.
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "allow" }));
    expect(respond).toHaveBeenCalledWith("r1", true);
  });

  it("passes the click handler to a plain notification", () => {
    const shows: Array<(() => void) | undefined> = [];
    const notifier = createApprovalNotifier({
      actions: false,
      show: (_options, onClick) => {
        shows.push(onClick);
        return { close: () => undefined };
      },
      respond: () => undefined,
    });
    const onClick = () => undefined;
    notifier.notify(REQUEST, onClick);
    expect(shows).toEqual([onClick]);
  });

  it("ignores a link without the right nonce, and answers only once", () => {
    const { notifier, respond } = notifierSetup(true);
    notifier.notify(REQUEST, () => undefined);
    notifier.handleLink(approvalLink({ id: "r1", nonce: "guess", answer: "allow" }));
    notifier.handleLink(approvalLink({ id: "r2", nonce: "nonce-1", answer: "allow" }));
    notifier.handleLink("dyno://approval?id=r1&answer=allow");
    expect(respond).not.toHaveBeenCalled();
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "deny" }));
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "allow" }));
    expect(respond).toHaveBeenCalledTimes(1);
    expect(respond).toHaveBeenCalledWith("r1", false);
  });

  it("stops answering once the notification is closed or replaced", () => {
    const { notifier, respond } = notifierSetup(true);
    const notice = notifier.notify(REQUEST, () => undefined);
    notice.close();
    notifier.handleLink(approvalLink({ id: "r1", nonce: "nonce-1", answer: "allow" }));
    notifier.notify({ ...REQUEST, id: "r2" }, () => undefined);
    notifier.notify({ ...REQUEST, id: "r3" }, () => undefined);
    notifier.handleLink(approvalLink({ id: "r2", nonce: "nonce-2", answer: "allow" }));
    expect(respond).not.toHaveBeenCalled();
  });

  it("leaves other dyno links to the other handlers", () => {
    const { notifier } = notifierSetup(true);
    expect(notifier.handleLink("dyno://open?org=https://x.crm.dynamics.com&table=account")).toBe(false);
  });
});

describe("answering from the notification, end to end", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  function system() {
    const send = vi.fn();
    const window = {
      isDestroyed: () => false,
      isFocused: () => false,
      isMinimized: () => false,
      restore: () => undefined,
      focus: () => undefined,
      flashFrame: () => undefined,
      webContents: { send },
    };
    const toasts: Array<{ xml: string; closed: boolean }> = [];
    let n = 0;
    const notifier = createApprovalNotifier({
      actions: true,
      show: (options) => {
        const toast = { xml: options.toastXml ?? "", closed: false };
        toasts.push(toast);
        return { close: () => void (toast.closed = true) };
      },
      // As McpService.respondApproval does: answer, then take the request down everywhere.
      respond: (id, allow) => {
        if (gate.current()?.id !== id) return;
        gate.respond(id, allow);
        ui.dismiss(id);
      },
      newNonce: () => `nonce-${++n}`,
    });
    const ui = createApprovalWindow({
      getWindow: () => window,
      notify: (request, onClick) => notifier.notify(request, onClick),
      onUnavailable: () => gate.failAll("unavailable"),
    });
    const gate = createApprovalGate({ ...ui, timeoutMs: 1000 });
    const linkFrom = (xml: string, label: string) => {
      const match = new RegExp(`content="${label}" activationType="protocol" arguments="([^"]+)"`).exec(xml);
      return match![1].replace(/&amp;/g, "&");
    };
    return { gate, notifier, toasts, send, linkFrom };
  }

  const draft = (summary: string): Omit<ApprovalRequest, "id"> => ({
    tool: REQUEST.tool,
    title: REQUEST.title,
    connection: REQUEST.connection,
    effect: REQUEST.effect,
    summary,
    args: {},
  });

  it("Allow and Deny resolve the request and take the dialog down", async () => {
    const { gate, notifier, toasts, send, linkFrom } = system();
    const first = gate.decide(draft("first"), false);
    const second = gate.decide(draft("second"), false);
    const firstId = gate.current()!.id;

    notifier.handleLink(linkFrom(toasts[0].xml, "Allow"));
    await expect(first).resolves.toBe("allowed");
    expect(send).toHaveBeenCalledWith("mcp-approval-dismiss", firstId);
    expect(toasts[0].closed).toBe(true);
    expect(toasts[1].closed).toBe(false);

    notifier.handleLink(linkFrom(toasts[1].xml, "Deny"));
    await expect(second).resolves.toBe("denied");
    expect(toasts[1].closed).toBe(true);
  });

  it("an old toast cannot answer another request", async () => {
    const { gate, notifier, toasts, linkFrom } = system();
    const first = gate.decide(draft("first"), false);
    const second = gate.decide(draft("second"), false);
    const staleAllow = linkFrom(toasts[0].xml, "Allow");
    const firstId = gate.current()!.id;

    // Answered in the app: the toast closes.
    notifier.handleLink("dyno://approval?id=x&nonce=y&answer=allow");
    gate.respond(firstId, false);
    await expect(first).resolves.toBe("denied");
    expect(toasts[0].closed).toBe(true);

    notifier.handleLink(staleAllow);
    notifier.handleLink(staleAllow.replace(firstId, gate.current()!.id));
    vi.advanceTimersByTime(1000);
    await expect(second).resolves.toBe("timed-out");
    expect(toasts[1].closed).toBe(true);
  });

  it("closes the toast when the request is cancelled", async () => {
    const { gate, toasts } = system();
    const controller = new AbortController();
    const result = gate.decide(draft("first"), false, controller.signal);
    controller.abort();
    await expect(result).resolves.toBe("cancelled");
    expect(toasts[0].closed).toBe(true);
  });
});
