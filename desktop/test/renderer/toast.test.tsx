import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ToastProvider, useToast, type ToastType } from "../../src/ui/shared/ui";

let show: (message: string, type?: ToastType) => void = () => {};

function Capture() {
  show = useToast().showToast;
  return null;
}

function renderToasts() {
  return render(
    <ToastProvider>
      <Capture />
    </ToastProvider>,
  );
}

function toast(message: string): HTMLElement {
  const el = screen.getByText(message).closest<HTMLElement>("[data-toast-type]");
  if (!el) throw new Error(`No toast for ${message}`);
  return el;
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe("ToastProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("dismisses a toast after 6 seconds", () => {
    renderToasts();
    act(() => show("Saved", "success"));
    expect(screen.getByRole("status")).toHaveTextContent("Saved");

    advance(5999);
    expect(screen.queryByText("Saved")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
  });

  it("keeps a hovered toast past 6 seconds and resumes with the remaining time when the pointer leaves", () => {
    renderToasts();
    act(() => show("Failed to load", "error"));
    expect(screen.getByRole("alert")).toHaveTextContent("Failed to load");

    advance(2000);
    fireEvent.pointerEnter(toast("Failed to load"));
    advance(20_000);
    expect(screen.queryByText("Failed to load")).toBeInTheDocument();

    fireEvent.pointerLeave(toast("Failed to load"));
    advance(3999);
    expect(screen.queryByText("Failed to load")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("Failed to load")).not.toBeInTheDocument();
  });

  it("waits at least 2 seconds after the pointer leaves", () => {
    renderToasts();
    act(() => show("Almost gone"));

    advance(5500);
    fireEvent.pointerEnter(toast("Almost gone"));
    advance(10_000);
    fireEvent.pointerLeave(toast("Almost gone"));

    advance(1999);
    expect(screen.queryByText("Almost gone")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("Almost gone")).not.toBeInTheDocument();
  });

  it("pauses while focus is on the Dismiss button", () => {
    renderToasts();
    act(() => show("Read me"));
    const button = screen.getByRole("button", { name: "Dismiss notification" });

    act(() => button.focus());
    advance(20_000);
    expect(screen.queryByText("Read me")).toBeInTheDocument();

    act(() => button.blur());
    advance(5999);
    expect(screen.queryByText("Read me")).toBeInTheDocument();
    advance(1);
    expect(screen.queryByText("Read me")).not.toBeInTheDocument();
  });

  it("stays paused while focus leaves but the pointer is still over it", () => {
    renderToasts();
    act(() => show("Both"));
    const button = screen.getByRole("button", { name: "Dismiss notification" });

    fireEvent.pointerEnter(toast("Both"));
    act(() => button.focus());
    act(() => button.blur());
    advance(20_000);
    expect(screen.queryByText("Both")).toBeInTheDocument();
  });

  it("only pauses the hovered toast", () => {
    renderToasts();
    act(() => show("First"));
    act(() => show("Second"));

    fireEvent.pointerEnter(toast("First"));
    advance(6000);
    expect(screen.queryByText("First")).toBeInTheDocument();
    expect(screen.queryByText("Second")).not.toBeInTheDocument();
  });

  it("removes the toast and its timer when dismissed with the X button", () => {
    renderToasts();
    act(() => show("Bye"));
    expect(vi.getTimerCount()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Bye")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("clears pending timers when the provider unmounts", () => {
    const { unmount } = renderToasts();
    act(() => show("One"));
    act(() => show("Two"));
    expect(vi.getTimerCount()).toBe(2);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
