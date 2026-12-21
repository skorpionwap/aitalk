import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { BoardView } from "../views/Board";
import { AgentsView } from "../views/Agents";

/* Lot 12 — interfața aprobărilor: #1 repornire-continuare, #3 sarcină importantă. */

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const invokeMock = vi.mocked(invoke);
const isTauriMock = vi.mocked(isTauri);

async function makeCtx(overrides: Partial<ViewProps> = {}): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id,
    act: async (fn) => { await fn(); },
    toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
    ...overrides,
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  isTauriMock.mockReturnValue(false);
  invokeMock.mockResolvedValue({ mock: false });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Lot 12: interfața pentru #1 și #3", () => {
  it("Board: sarcina importantă nefinită arată ⭐ și „așteaptă verificarea altui agent”", async () => {
    const ctx = await makeCtx();
    const full = await ctx.api.getSnapshot();
    // A1 importantă, dar în lucru (nu „facut”) → chip-ul de așteptare apare
    ctx.snap = { ...full, tasks: full.tasks.map((t) => t.id === "A1" ? { ...t, state: "in_lucru" } : t) };
    render(<BoardView ctx={ctx} />);
    await waitFor(() => expect(screen.getAllByText(/⭐ importantă/).length).toBeGreaterThanOrEqual(1));
    expect(screen.getAllByText(/așteaptă verificarea altui agent/).length).toBeGreaterThanOrEqual(1);
  });

  it("Agents: agentul căzut primește „🔄 Repornește și continuă”", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "restartAgentContinue").mockResolvedValue(undefined);
    // primul agent mock (claude-acp) îl pun în eroare
    const full = await ctx.api.getSnapshot();
    ctx.snap = { ...full, agents: full.agents.map((a, i) => i === 0 ? { ...a, status: "eroare" } : a) };
    render(<AgentsView ctx={ctx} />);
    const btn = await screen.findByRole("button", { name: /Repornește și continuă/ });
    fireEvent.click(btn);
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid, "claude-acp"));
  });
});
