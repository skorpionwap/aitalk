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
  it("la agentul oprit setările sunt active, se salvează pe loc și nu se dublează «Repornește»", async () => {
    const ctx = await makeCtx();
    const oprit = {
      ...ctx.snap.agents[0],
      handle: "claude-oprit",
      status: "oprit" as const,
      model: "claude-opus-4-5",
      configDorita: { model: "claude-sonnet-4-5", config: { gandire: "high" } },
      configOptions: [
        { id: "model", label: "Model", type: "select" as const, value: "claude-opus-4-5",
          options: [{ value: "claude-opus-4-5", label: "Opus" }, { value: "claude-sonnet-4-5", label: "Sonnet" }] },
        { id: "gandire", label: "Nivel de gândire", type: "select" as const, value: "low",
          options: [{ value: "low", label: "mic" }, { value: "high", label: "mare" }] },
      ],
    };
    ctx.snap = { ...ctx.snap, agents: [oprit] };
    const spyConfig = vi.spyOn(ctx.api, "setAgentConfig").mockResolvedValue();
    const spyEdit = vi.spyOn(ctx.api, "editAgent").mockResolvedValue();

    render(<AgentManage ctx={ctx} agent={oprit} />);

    expect(screen.queryByRole("button", { name: /Editează/ })).toBeNull();
    // listele arată alegerea salvată pentru repornire și se pot schimba
    const model = screen.getByLabelText(/^Model:/) as HTMLSelectElement;
    const gandire = screen.getByLabelText(/Nivel de gândire/) as HTMLSelectElement;
    expect([model.value, gandire.value, model.disabled, gandire.disabled]).toEqual(["claude-sonnet-4-5", "high", false, false]);
    fireEvent.change(gandire, { target: { value: "low" } });
    await waitFor(() => expect(spyConfig).toHaveBeenCalledWith(ctx.sid, "claude-oprit", "gandire", "low"));

    const rol = screen.getByLabelText(/^Rol:/);
    fireEvent.change(rol, { target: { value: "reviewer" } });
    fireEvent.blur(rol);
    await waitFor(() => expect(spyEdit).toHaveBeenCalledWith(ctx.sid, "claude-oprit", { rol: "reviewer" }));
    // repornirea are un singur buton, sus în panou, nu încă unul lângă câmpuri
    expect(screen.queryByRole("button", { name: /Repornește/ })).toBeNull();
  });

  it("la un agent pornit nu apar câmpurile de repornire; motivul refuzului de model apare lângă modelul real", async () => {
    const ctx = await makeCtx();
    const pornit = {
      ...ctx.snap.agents[0],
      status: "liber" as const,
      model: "gpt-6-luna",
      detalii: "modelul ales (gpt-6.3-astra) nu e permis",
    };
    ctx.snap = { ...ctx.snap, agents: [pornit] };

    render(<AgentManage ctx={ctx} agent={pornit} />);
    expect(screen.queryByRole("button", { name: /^Repornește$/ })).toBeNull();
    expect(screen.queryByLabelText(/^Folder:/)).toBeNull();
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
