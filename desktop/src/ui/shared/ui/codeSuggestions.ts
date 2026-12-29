import { acceptCompletion, autocompletion, closeCompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import { Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, type Tooltip } from "@codemirror/view";
import type { CodeEditorProps } from "./CodeEditor";

/** How long an answer may take before the editor says that it is loading. */
const LOADING_AFTER_MS = 300;

interface Status {
  pos: number;
  title: string;
  detail?: string;
}

const setStatus = StateEffect.define<Status | null>();

/** A line of text where the list would be, while there is no list to show. */
const statusField = StateField.define<Status | null>({
  create: () => null,
  update(status, transaction) {
    for (const effect of transaction.effects) if (effect.is(setStatus)) return effect.value;
    return transaction.docChanged || transaction.selection ? null : status;
  },
  provide: (field) => showTooltip.from(field, (status) => (status ? statusTooltip(status) : null)),
});

function statusTooltip(status: Status): Tooltip {
  return {
    pos: status.pos,
    create: () => {
      const dom = document.createElement("div");
      dom.className = "cm-suggestionStatus";
      dom.setAttribute("role", "status");
      dom.textContent = status.title;
      if (status.detail) {
        const detail = document.createElement("div");
        detail.className = "cm-suggestionStatusDetail";
        detail.textContent = status.detail;
        dom.append(detail);
      }
      return { dom };
    },
  };
}

const theme = EditorView.theme({
  ".cm-tooltip": {
    backgroundColor: "var(--color-raised)",
    color: "var(--color-fg)",
    border: "1px solid var(--color-line)",
    borderRadius: "var(--radius-sm)",
    zIndex: "40",
  },
  ".cm-tooltip.cm-suggestionStatus": { padding: "4px 8px", maxWidth: "28rem" },
  ".cm-suggestionStatusDetail": { color: "var(--color-fg-muted)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", maxHeight: "16rem", minWidth: "20rem" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "baseline",
    gap: "8px",
    padding: "2px 8px",
    lineHeight: "1.25rem",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--color-accent-soft)",
    color: "var(--color-fg-strong)",
  },
  ".cm-completionDetail": { color: "var(--color-fg-muted)", fontStyle: "normal", marginLeft: "0", fontFamily: "var(--font-sans)" },
  ".cm-suggestionKind": { color: "var(--color-fg-muted)", marginLeft: "auto", paddingLeft: "12px", fontFamily: "var(--font-sans)" },
});

export function codeSuggestions(suggest: NonNullable<CodeEditorProps["suggest"]>, loadingLabel = "Loading suggestions…"): Extension {
  let answered = false;

  const source = async (context: CompletionContext): Promise<CompletionResult | null> => {
    // After a space the list opens only on request, so Enter still starts a new line there.
    if (!context.explicit && !context.matchBefore(/[\w.\]]$/)) return null;

    const { view } = context;
    const { pos } = context;
    const abort = new AbortController();
    context.addEventListener("abort", () => abort.abort(), { onDocChange: true });
    const show = (status: Status | null) => {
      if (!abort.signal.aborted) view?.dispatch({ effects: setStatus.of(status) });
    };
    const loading = setTimeout(() => {
      if (!answered) show({ pos, title: loadingLabel });
    }, LOADING_AFTER_MS);

    try {
      const { items, replaceLength } = await suggest(context.state.doc.toString(), pos, abort.signal);
      answered = true;
      show(null);
      const from = pos - replaceLength;
      // A list that offers only what is already typed would take the next Enter for nothing.
      if (items.length === 0 || (items.length === 1 && items[0].text === context.state.sliceDoc(from, pos))) return null;
      return {
        from,
        // The server matches and orders. The text has changed on the next key, so it is asked again.
        filter: false,
        options: items.map((item) => ({
          label: item.label ?? item.text,
          apply: item.text,
          detail: item.detail ?? undefined,
          type: item.kind,
        })),
      };
    } catch (error) {
      show({ pos, title: "Suggestions are unavailable.", detail: (error as Error).message });
      return null;
    } finally {
      clearTimeout(loading);
    }
  };

  return [
    statusField,
    theme,
    autocompletion({
      override: [source],
      icons: false,
      maxRenderedOptions: 100,
      addToOptions: [
        {
          position: 90,
          render: (completion) => {
            const kind = document.createElement("span");
            kind.className = "cm-suggestionKind";
            kind.textContent = completion.type ?? "";
            return kind;
          },
        },
      ],
    }),
    Prec.high(
      keymap.of([
        { key: "Tab", run: acceptCompletion },
        {
          // Submitting ends the typing, so a list must not stay open or arrive after it.
          key: "Mod-Enter",
          run: (view) => {
            closeCompletion(view);
            return false;
          },
        },
        {
          key: "Escape",
          run: (view) => {
            if (!view.state.field(statusField)) return false;
            view.dispatch({ effects: setStatus.of(null) });
            return true;
          },
        },
      ]),
    ),
  ];
}
