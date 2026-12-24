import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { InviteAgentDialog } from "../components/Dialogs";
import { AcumView } from "../views/Acum";

/* Lot 11 — secretarul sesiunii: bifă la invitație, ⭐ în echipă, alegere/scoatere owner-only. */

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

describe("Lot 11: secretarul sesiunii", () => {
  it("HttpApi: invitația trimite secretar=true; alegerea pe ruta dedicată", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      urls.push(String(url)); bodies.push(init?.body ? JSON.parse(init.body) : null);
      return { ok: true, json: async () => ({}) };
    }));
    const api = new HttpApi();
    await api.inviteAgent("s1", { preset: "opencode", model: "", handle: "sec", role: "", task: "", secretar: true });
    await api.setSecretar("s1", "");
    expect(urls[0]).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/acp/agenti");
    expect(bodies[0]).toMatchObject({ pe: "sec", secretar: true });
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/secretar");
    expect(bodies[1]).toMatchObject({ de: "owner", handle: "" });
  });

  it("dialogul de invitație: bifă „secretar” pleacă în invitație", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "inviteAgent").mockResolvedValue(undefined);
    render(<InviteAgentDialog ctx={ctx} />);
    fireEvent.click(screen.getByLabelText(/secretar/));
    fireEvent.click(screen.getByText("Invită și pornește"));
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid,
      expect.objectContaining({ secretar: true, handle: expect.stringMatching(/^claude(-|$)/) })));
  });

  it("Acum: echipa arată ⭐ secretar pe rândul desemnat", async () => {
    const ctx = await makeCtx();
    const full = await ctx.api.getSnapshot();
    ctx.snap = { ...full, secretar: "claude-acp" };
    render(<AcumView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText(/⭐ secretar/)).toBeTruthy());
  });

  it("MockApi: invitația cu secretar desemnează; setSecretar schimbă", async () => {
    const api = new MockApi();
    await api.inviteAgent("s", { preset: "opencode", model: "", handle: "sec", role: "", task: "", secretar: true });
    const snap = await api.getSnapshot();
    expect(snap.secretar).toBe("sec");
    await api.setSecretar("s", "");
    expect((await api.getSnapshot()).secretar).toBe("");
  });
});
