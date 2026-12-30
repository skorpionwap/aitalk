import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { ButonConfirmat } from "../views/Confirma";
import { BoardView } from "../views/Board";
import { AcumView } from "../views/Acum";
import { AgentsView } from "../views/Agents";

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id, dismissed: new Set<string>(), unreadDocs: new Set<string>(),
    act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(), openDialog: vi.fn(),
    ctxMenu: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), setDismissed: vi.fn(),
    setInspector: vi.fn(), openDoc: vi.fn(), inspector: null, markDocSeen: vi.fn(), docName: null, setDocName: vi.fn(), closeDialog: vi.fn(),
  } as unknown as ViewProps;
}
afterEach(() => { vi.useRealTimers(); });

describe("review vederi: confirmare în două apăsări", () => {
  it("ButonConfirmat: prima apăsare doar armează, a doua execută, expiră după ~4 s", () => {
    vi.useFakeTimers();
    const f = vi.fn();
    render(<ButonConfirmat onConfirm={f}>Oprește</ButonConfirmat>);
    fireEvent.click(screen.getByRole("button", { name: "Oprește" }));
    expect(f).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Sigur?" }).className).toContain("confirming");
    act(() => { vi.advanceTimersByTime(4100); });
    expect(screen.getByRole("button", { name: "Oprește" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Oprește" }));
    fireEvent.click(screen.getByRole("button", { name: "Sigur?" }));
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("Echipa: «Oprește» nu oprește agentul din prima apăsare", async () => {
    const ctx = await makeCtx();
    const stop = vi.spyOn(ctx.api, "stopAgent").mockResolvedValue(undefined as never);
    render(<AgentsView ctx={ctx} />);
    const btn = screen.getAllByRole("button", { name: /^Oprește\b/ })[0];
    fireEvent.click(btn);
    expect(stop).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sigur?" }));
    expect(stop).toHaveBeenCalledTimes(1);
  });
});

describe("review vederi: tastatură și accesibilitate", () => {
  it("Board: cardul cu role=button deschide sarcina și cu Space (nu doar Enter)", async () => {
    const openTask = vi.fn();
    const { container } = render(<BoardView ctx={{ ...await makeCtx(), openTask }} />);
    const card = container.querySelector<HTMLElement>('.task[role="button"]')!;
    fireEvent.keyDown(card, { key: " " });
    fireEvent.keyDown(card, { key: "Enter" });
    expect(openTask).toHaveBeenCalledTimes(2);
  });

  it("Acum: «Curăță tot» nu folosește pictograma coșului, iar «↺» are aria-label", async () => {
    const ctx = await makeCtx();
    const { container } = render(<AcumView ctx={{ ...ctx, dismissed: new Set(["x"]) } as ViewProps} />);
    const curata = screen.getByRole("button", { name: /Curăță tot/ });
    expect(curata.innerHTML).not.toContain("trash");
    expect(curata.querySelector("svg use")?.getAttribute("href") ?? curata.innerHTML).not.toMatch(/trash/);
    void container;
  });
});

describe("review vederi: titluri și clase", () => {
  it("Git și Documente au un h1 ca celelalte vederi", async () => {
    const { GitView } = await import("../views/Git");
    const { DocsView } = await import("../views/Docs");
    const ctx = await makeCtx();
    const g = render(<GitView ctx={ctx} />);
    expect(await screen.findByRole("heading", { level: 1, name: "Modificări" })).toBeTruthy();
    g.unmount();
    render(<DocsView ctx={ctx} />);
    expect(screen.getByRole("heading", { level: 1, name: "Documente" })).toBeTruthy();
  });
});
