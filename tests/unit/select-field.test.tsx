// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { SelectField } from "@/components/ui/select-field";

/** SelectField is the drop-in for a native <select>: same string values in and out, a selectable
 * "" option works, and a disabled "" option is a prompt (placeholder) that `required` enforces. */

function Controlled({ initial, options, required, onChange }: { initial: string; options: { value: string; label: string; disabled?: boolean }[]; required?: boolean; onChange?: (v: string) => void }) {
  const [v, setV] = useState(initial);
  return (
    <form data-testid="form">
      <SelectField aria-label="Pick" value={v} required={required} options={options} onValueChange={(x) => { setV(x); onChange?.(x); }} />
    </form>
  );
}

describe("SelectField", () => {
  it("shows the label of the current value before the menu is ever opened", () => {
    render(<Controlled initial="b" options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Bravo" }]} />);
    expect(screen.getByRole("combobox", { name: "Pick" }).textContent).toContain("Bravo");
  });

  it("treats a selectable \"\" option as a real choice", () => {
    render(<Controlled initial="" options={[{ value: "", label: "No suggestion" }, { value: "a", label: "Alpha" }]} />);
    expect(screen.getByRole("combobox", { name: "Pick" }).textContent).toContain("No suggestion");
  });

  it("treats a disabled \"\" option as a prompt: placeholder shown, required blocks the form", () => {
    render(<Controlled initial="" required options={[{ value: "", label: "Choose a reason", disabled: true }, { value: "Vendor", label: "Vendor" }]} />);
    expect(screen.getByRole("combobox", { name: "Pick" }).textContent).toContain("Choose a reason");
    expect((screen.getByTestId("form") as HTMLFormElement).checkValidity()).toBe(false);
  });

  it("passes the chosen option's value straight through", async () => {
    const onChange = vi.fn();
    render(<Controlled initial="" options={[{ value: "", label: "None" }, { value: "x1", label: "Project X" }]} onChange={onChange} />);
    const trigger = screen.getByRole("combobox", { name: "Pick" });
    fireEvent.pointerDown(trigger, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(trigger, { button: 0 });
    fireEvent.click(trigger);
    const option = await screen.findByRole("option", { name: "Project X" });
    fireEvent.pointerDown(option, { pointerType: "mouse", button: 0 });
    fireEvent.mouseDown(option, { button: 0 });
    fireEvent.pointerUp(option, { pointerType: "mouse", button: 0 });
    fireEvent.mouseUp(option, { button: 0 });
    fireEvent.click(option);
    expect(onChange).toHaveBeenCalledWith("x1");
  });
});
