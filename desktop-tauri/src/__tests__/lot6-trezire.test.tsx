import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi, mapAgent } from "../api/http";
import type { ViewProps } from "../components/context";
import { InviteAgentDialog } from "../components/Dialogs";
import { AgentSertar } from "../views/Agents";

/* Lot 6 — trezire per agent: alegerea la invitație + schimbare live din cardul agentului.
 * Contract: `trezire: "mereu" | "chemat"`, POST …/acp/agenti/{handle}/trezire. */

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

describe("Lot 6: trezire per agent în interfață", () => {
  it("mapAgent: câmpul trezire din nucleu ajunge pe instanță", () => {
    const a = mapAgent({ handle: "h", preset: "claude", trezire: "chemat" });
    expect(a.trezire).toBe("chemat");
    const b = mapAgent({ handle: "h", preset: "claude" });
    expect(b.trezire).toBeUndefined();
  });

  it("HttpApi: invitația trimite trezire; schimbarea merge pe ruta trezire", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      urls.push(String(url)); bodies.push(init?.body ? JSON.parse(init.body) : null);
      return { ok: true, json: async () => ({}) };
    }));
    const api = new HttpApi();
    await api.inviteAgent("s1", { preset: "claude", model: "", handle: "h1", role: "", task: "", trezire: "chemat" });
    expect(bodies[0]).toMatchObject({ pe: "h1", trezire: "chemat", mod_permisiune: "deplin" });
    await api.setAgentTrezire("s1", "h1", "mereu");
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/acp/agenti/h1/trezire");
    expect(bodies[1]).toMatchObject({ de: "owner", trezire: "mereu" });
  });

  it("dialogul de invitație: alegerea „doar când e chemat” pleacă în invitație", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "inviteAgent").mockResolvedValue(undefined);
    render(<InviteAgentDialog ctx={ctx} />);
    const sel = [...document.querySelectorAll("select")].find(
      (s2) => [...s2.options].some((o) => o.value === "chemat"));
    expect(sel).toBeTruthy();
    fireEvent.change(sel!, { target: { value: "chemat" } });
    fireEvent.click(screen.getByText("Invită și pornește"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid,
      expect.objectContaining({ trezire: "chemat", handle: expect.stringMatching(/^claude(-|$)/) })));
  });

  it("cardul agentului: schimbarea selectului apelează setAgentTrezire", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "setAgentTrezire").mockResolvedValue(undefined);
    render(<AgentSertar ctx={ctx} handle="claude-acp" onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Configurare" }));
    const sel = await waitFor(() => {
      const s2 = [...document.querySelectorAll("select")].find(
        (s3) => [...s3.options].some((o) => o.value === "chemat"));
      if (!s2) throw new Error("selectul de trezire nu e randat încă");
      return s2;
    });
    fireEvent.change(sel, { target: { value: "chemat" } });
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid, "claude-acp", "chemat"));
  });
});
