import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: { business_id: "biz-1" } }) }));
import PrinterTest from "@/pages/PrinterTest";

beforeEach(() => {
  localStorage.clear();
  vi.useRealTimers();
});

const renderPage = () => render(<MemoryRouter><PrinterTest /></MemoryRouter>);

describe("printer test screen", () => {
  it("browser profile: sample receipt previews every line at 32 columns and uses window.print", async () => {
    vi.useFakeTimers();
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    renderPage();
    fireEvent.change(screen.getByLabelText("Printer profile"), { target: { value: "browser-58" } });
    fireEvent.click(screen.getByText("Sample receipt"));
    const pre = await vi.waitFor(() => screen.getByTestId("ticket-preview"));
    const lines = (pre.textContent ?? "").split("\n");
    expect(lines.every((l) => l.length <= 32)).toBe(true);
    expect(pre.textContent).toContain("END OF TEST RECEIPT");
    vi.advanceTimersByTime(400);
    expect(print).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/A browser cannot open a cash drawer/)).toBeInTheDocument();
  });

  it("drawer test asks for confirmation and sends nothing when declined", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(window, "confirm").mockReturnValue(false);
    renderPage();
    fireEvent.change(screen.getByLabelText("Printer profile"), { target: { value: "escpos-58" } });
    fireEvent.click(screen.getByText("Open cash drawer (test)"));
    expect(window.confirm).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("drawer test without the core audit endpoint is refused, no pulse", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    vi.spyOn(window, "confirm").mockReturnValue(true);
    renderPage();
    fireEvent.change(screen.getByLabelText("Printer profile"), { target: { value: "escpos-58" } });
    fireEvent.click(screen.getByText("Open cash drawer (test)"));
    expect(await screen.findByRole("status")).toHaveTextContent(/audit endpoint/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("the profile choice is saved for this business", () => {
    renderPage();
    fireEvent.change(screen.getByLabelText("Printer profile"), { target: { value: "escpos-80" } });
    expect(localStorage.getItem("ng.printerProfile.v1:biz-1:-:-")).toContain('"paperWidthMm":80');
  });
});
