import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Operations } from "./App.js";

class FakeWebSocket {
  static OPEN = 1; readyState = 1; onopen: (() => void) | null = null; onmessage: ((event: { data: string }) => void) | null = null; onclose: (() => void) | null = null; onerror: (() => void) | null = null;
  constructor(_url: string) { queueMicrotask(() => this.onopen?.()); }
  close() { this.onclose?.(); }
}
vi.stubGlobal("WebSocket", FakeWebSocket);
vi.stubGlobal("fetch", vi.fn());

describe("Operations", () => {
  it("renders a safe disconnected state inside the A3 interface", () => {
    window.history.replaceState(null, "", "#operacao");
    render(<Operations />);
    expect(screen.getByText("Aguardando telemetria")).toBeInTheDocument();
    expect(screen.getByText(/Comandos de movimento bloqueados/)).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});
