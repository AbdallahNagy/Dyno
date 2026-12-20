import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { ToastContext, type Toast, type ToastType } from "./ToastContext";
import { cn } from "./cn";

const toastStyles: Record<ToastType, { bar: string; icon: string; Icon: LucideIcon }> = {
  error: { bar: "border-l-danger", icon: "text-danger", Icon: CircleAlert },
  success: { bar: "border-l-ok", icon: "text-ok", Icon: CircleCheck },
  info: { bar: "border-l-accent-text", icon: "text-accent-text", Icon: Info },
  warning: { bar: "border-l-warn", icon: "text-warn", Icon: TriangleAlert },
};

/** How long a toast stays up before it dismisses itself. */
const TOAST_DURATION_MS = 6000;
/** The shortest wait after hover or focus leaves, so a toast doesn't vanish the instant the cursor moves off. */
const MIN_RESUME_MS = 2000;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(0);

  const showToast = useCallback((message: string, type: ToastType = "info") => {
    const id = ++nextId.current;
    setToasts((prev) => [...prev, { id, message, type }]);
  }, []);

  const dismiss = useCallback(
    (id: number) => setToasts((prev) => prev.filter((t) => t.id !== id)),
    [],
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed bottom-8 right-4 flex flex-col gap-2 z-50 max-w-sm w-full">
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} onDismiss={dismiss} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/**
 * One toast. It owns its auto-dismiss timer, which pauses while the pointer is over the toast or
 * keyboard focus is inside it, and is cleared when the toast unmounts.
 */
function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  const { id } = toast;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const remaining = useRef(TOAST_DURATION_MS);
  const startedAt = useRef(0);
  const hovered = useRef(false);
  const focused = useRef(false);

  const pause = useCallback(() => {
    if (timer.current === undefined) return;
    clearTimeout(timer.current);
    timer.current = undefined;
    remaining.current -= Date.now() - startedAt.current;
  }, []);

  const start = useCallback(
    (delay: number) => {
      if (timer.current !== undefined || hovered.current || focused.current) return;
      startedAt.current = Date.now();
      remaining.current = delay;
      timer.current = setTimeout(() => {
        timer.current = undefined;
        onDismiss(id);
      }, delay);
    },
    [id, onDismiss],
  );

  useEffect(() => {
    start(TOAST_DURATION_MS);
    return pause;
  }, [start, pause]);

  const resume = () => start(Math.max(remaining.current, MIN_RESUME_MS));

  const { bar, icon, Icon } = toastStyles[toast.type];
  return (
    <div
      data-toast-type={toast.type}
      role={toast.type === "error" ? "alert" : "status"}
      onPointerEnter={() => {
        hovered.current = true;
        pause();
      }}
      onPointerLeave={() => {
        hovered.current = false;
        resume();
      }}
      onFocus={() => {
        focused.current = true;
        pause();
      }}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        focused.current = false;
        resume();
      }}
      className={cn(
        "flex items-start gap-2.5 p-3 rounded-sm text-sm shadow-lg",
        "bg-raised text-fg border border-line border-l-4",
        bar,
      )}
    >
      <Icon size={16} className={cn("shrink-0 mt-0.5", icon)} aria-hidden="true" />
      <span className="flex-1 break-words">{toast.message}</span>
      <button
        type="button"
        onClick={() => onDismiss(id)}
        aria-label="Dismiss notification"
        className="shrink-0 rounded-sm text-fg-muted hover:text-fg-strong mt-0.5"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
