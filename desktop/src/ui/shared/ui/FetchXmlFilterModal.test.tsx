import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FetchXmlFilterModal } from "./FetchXmlFilterModal";

describe("FetchXmlFilterModal", () => {
  it("renders the default title and applies a blank filter", () => {
    const onApply = vi.fn();
    render(<FetchXmlFilterModal open value="" onClose={() => undefined} onApply={onApply} />);
    expect(screen.getByRole("dialog", { name: "FetchXML Filter" })).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(onApply).toHaveBeenCalledWith("");
  });

  it("uses a custom title and hint", () => {
    render(
      <FetchXmlFilterModal
        open
        value=""
        onClose={() => undefined}
        onApply={() => undefined}
        title="Filter User"
        hint="Leave blank to include every association."
      />,
    );
    expect(screen.getByRole("dialog", { name: "Filter User" })).toBeVisible();
    expect(screen.getByText("Leave blank to include every association.")).toBeVisible();
  });
});
