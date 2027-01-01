import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inBucati, TerminalView } from "../views/Terminal";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";

const scris: string[] = [];
let trimite: (d: string) => void = () => {};
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 100; rows = 30;
    loadAddon() {} open() {} focus() {} dispose() {}
    write(d: Uint8Array | string) { scris.push(typeof d === "string" ? d : new TextDecoder().decode(d)); }
    onData(f: (d: string) => void) { trimite = f; }
  },
}));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class { fit() {} } }));

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return { snap, api, sid: snap.session.id, toast: vi.fn() } as unknown as ViewProps;
}

afterEach(() => { cleanup(); scris.length = 0; });

describe("Terminal", () => {
  it("deschide, arată ieșirea, trimite tastele în ordine și închide cu confirmare", async () => {
    const ctx = await makeCtx();
    const scrie = vi.spyOn(ctx.api, "writeTerminal");
    render(<TerminalView ctx={ctx} activ />);
    fireEvent.click(await screen.findByRole("button", { name: /Terminal nou$/ }));
    await waitFor(() => expect(scris.join("")).toContain("$ "));
    trimite("l"); trimite("s\n");
    fireEvent.click(screen.getByRole("button", { name: "Ctrl+C" }));
    await waitFor(() => expect(scrie.mock.calls.map((c) => c[2])).toEqual(["l", "s\n", "\x03"]));
    await waitFor(() => expect(scris.join("")).toContain("ls\n"));
    fireEvent.click(screen.getByRole("button", { name: "Închide" }));
    fireEvent.click(screen.getByRole("button", { name: "Închizi terminalul?" }));
    await screen.findByText(/Niciun terminal deschis/);
  });

  it("butonul unei unelte o pornește; pagina ascunsă nu urmărește nimic", async () => {
    const ctx = await makeCtx();
    const citeste = vi.spyOn(ctx.api, "readTerminal");
    const v = render(<TerminalView ctx={ctx} activ />);
    fireEvent.click(await screen.findByRole("button", { name: "claude" }));
    await screen.findByRole("tab", { name: /claude/ });
    v.rerender(<TerminalView ctx={ctx} activ={false} />);
    await new Promise((r) => setTimeout(r, 500));
    const n = citeste.mock.calls.length;
    await new Promise((r) => setTimeout(r, 500));
    expect(citeste.mock.calls.length).toBe(n);
  });
});

describe("lipire mare în terminal", () => {
  it("pleacă în bucăți, fără să rupă un caracter din două jumătăți", () => {
    const text = "a".repeat(9) + "😀" + "b".repeat(12);
    const bucati = inBucati(text, 10);
    expect(bucati.join("")).toBe(text);
    expect(bucati.every((b) => b.length <= 10 && !/[\ud800-\udbff]$/.test(b))).toBe(true);
  });
});
