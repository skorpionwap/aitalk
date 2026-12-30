import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { AgentManage } from "../views/Agents";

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
  vi.unstubAllGlobals();
});

describe("R8 UI: editarea unui agent ACP oprit, aplicată la «Repornește» (#120)", () => {
  it("butonul «Editează» apare la agentul oprit, arată ce se aplică la repornire și salvează modelul nou", async () => {
    const ctx = await makeCtx();
    const oprit = {
      ...ctx.snap.agents[0],
      handle: "claude-oprit",
      status: "oprit" as const,
      model: "claude-opus-4-5",
      configDorita: { model: "claude-opus-4-5" },
    };
    ctx.snap = { ...ctx.snap, agents: [oprit] };
    const spyEdit = vi.spyOn(ctx.api, "editAgent").mockResolvedValue();
    const spyRestart = vi.spyOn(ctx.api, "restartAgentContinue").mockResolvedValue();

    render(<AgentManage ctx={ctx} agent={oprit} />);

    // arată ce se aplică la repornire
    expect(screen.getByTestId("la-repornire-claude-oprit").textContent).toContain("claude-opus-4-5");

    // deschide formularul «Editează»
    fireEvent.click(screen.getByRole("button", { name: /^Editează$/i }));
    const modelSel = screen.getByLabelText(/Model \(la repornire\)/i) as HTMLSelectElement;
    fireEvent.change(modelSel, { target: { value: "claude-sonnet-4-5" } });

    fireEvent.click(screen.getByRole("button", { name: /Salvează și repornește/i }));
    await waitFor(() => expect(spyEdit).toHaveBeenCalledWith(
      ctx.sid, "claude-oprit", expect.objectContaining({ model: "claude-sonnet-4-5" })));
    await waitFor(() => expect(spyRestart).toHaveBeenCalledWith(ctx.sid, "claude-oprit"));
  });

  it("butonul «Editează» NU apare la un agent pornit; motivul refuzului de model apare lângă modelul real", async () => {
    const ctx = await makeCtx();
    const pornit = {
      ...ctx.snap.agents[0],
      status: "liber" as const,
      model: "gpt-6-luna",
      detalii: "modelul ales (gpt-6.3-astra) nu e permis",
    };
    ctx.snap = { ...ctx.snap, agents: [pornit] };

    render(<AgentManage ctx={ctx} agent={pornit} />);
    expect(screen.queryByRole("button", { name: /^Editează$/i })).toBeNull();
    expect(screen.getByText(/model gpt-6-luna/i)).toBeTruthy();
    expect(screen.getByText(/gpt-6\.3-astra.*nu e permis/i)).toBeTruthy();
  });

  it("HttpApi.editAgent folosește POST /api/v1/sesiuni/{sid}/acp/agenti/{handle}/editeaza", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    })));
    const api = new HttpApi();
    await api.editAgent("s1", "codex", { model: "gpt-6-luna", rol: "reviewer", preset: "codex" });
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/acp/agenti/codex/editeaza");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      de: "owner", model: "gpt-6-luna", rol: "reviewer", preset: "codex",
    });
  });
});
