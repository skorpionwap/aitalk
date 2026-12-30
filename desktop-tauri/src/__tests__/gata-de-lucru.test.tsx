import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { AgentSertar, AgentsView } from "../views/Agents";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

async function makeCtx(): Promise<ViewProps> {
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
  };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("P8: «Gata de lucru» pe fiecare agent (doar fapte)", () => {
  it("afișează pe un singur rând: conectat, mod de trezire, ultim contact, sarcina activă, context și cotă", async () => {
    const ctx = await makeCtx();
    render(<AgentsView ctx={ctx} />);
    const row = screen.getByTestId("gata-de-lucru-claude-acp");
    const txt = row.textContent || "";
    expect(txt).toMatch(/conectat/i);
    expect(txt).toMatch(/trezire:\s*la orice mesaj/i);
    expect(txt).toMatch(/ultim contact/i);
    expect(txt).toMatch(/sarcină:\s*A2/i);
    expect(txt).toMatch(/context\s*96\.0k\/200\.0k/i);
    expect(txt).toMatch(/cotă:\s*62%/i);
    // numai fapte, fără stări deduse
    expect(txt).not.toMatch(/sănătos|optim|gata de lucru/i);
  });

  it("afișează fapte cinstite (oprit, fără sarcină, neraportat) când lipsesc datele", async () => {
    const ctx = await makeCtx();
    ctx.snap = {
      ...ctx.snap,
      agents: [
        {
          handle: "codex-oprit",
          preset: "codex",
          appName: "Codex",
          model: "gpt-6-luna",
          role: "reviewer",
          status: "oprit",
          trezire: "chemat",
          configOptions: [],
          slashCommands: [],
          plan: [],
          toolCalls: [],
          usage: {},
        },
      ],
      tasks: [],
    };
    render(<AgentsView ctx={ctx} />);
    const row = screen.getByTestId("gata-de-lucru-codex-oprit");
    const txt = row.textContent || "";
    expect(txt).toMatch(/neconectat\s*\(oprit\)/i);
    expect(txt).toMatch(/trezire:\s*doar când e chemat/i);
    expect(txt).toMatch(/ultim contact:\s*—/i);
    expect(txt).toMatch(/sarcină:\s*niciuna/i);
    expect(txt).toMatch(/context neraportat/i);
    expect(txt).toMatch(/cotă:\s*neraportată/i);
  });

  it("modul «dirijat» se poate alege din sertarul agentului", async () => {
    const ctx = await makeCtx();
    render(<AgentSertar ctx={ctx} handle={ctx.snap.agents[0].handle} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Configurare" }));
    expect(screen.getAllByRole("option", { name: /dirijat/i }).length).toBeGreaterThan(0);
  });
});
