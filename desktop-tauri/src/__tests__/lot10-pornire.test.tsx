import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { NewSessionDialog } from "../components/Dialogs";
import { SetariView } from "../views/Rest";
import { Chat } from "../views/Chat";

/* Lot 10 — pornire în 3 pași (scop obligatoriu), invitație scurtă/completă,
 * numele afișat al owner-ului. */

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

describe("Lot 10: pornire în 3 pași și numele owner-ului", () => {
  it("NewSessionDialog: pași, scop obligatoriu, onCreated(id, invita=true) pentru apelant", async () => {
    const ctx = await makeCtx();
    const spyCreate = vi.spyOn(ctx.api, "createSession").mockResolvedValue("sesiune-noua");
    const onCreated = vi.fn();
    render(<NewSessionDialog ctx={ctx} onCreated={onCreated} />);
    // pasul 1: folder + continuă
    fireEvent.click(screen.getByText("Continuă →"));
    // pasul 2: scop obligatoriu — butonul „Continuă” e dezactivat fără scop
    expect((screen.getByText("Continuă →") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/Ce trebuie rezolvat/), { target: { value: "să reparăm X" } });
    fireEvent.click(screen.getByText("Continuă →"));
    // pasul 3: nume opțional + invitați; creează
    fireEvent.click(screen.getByText("Creează sesiunea"));
    await waitFor(() => expect(spyCreate).toHaveBeenCalledWith("", "să reparăm X", expect.any(String), "implementare"));
    // apelantul deschide invitația DUPĂ ce sesiunea nouă e activă (corectura din #193/review)
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith("sesiune-noua", true));
  });

  it("Setări: numele afișat al owner-ului se salvează prin API", async () => {
    const ctx = await makeCtx();
    const spySet = vi.spyOn(ctx.api, "setOwnerNume").mockResolvedValue("Mircea");
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    const input = await screen.findByPlaceholderText("owner");
    fireEvent.change(input, { target: { value: "Mircea" } });
    fireEvent.click(screen.getByText("💾 Salvează"));
    await waitFor(() => expect(spySet).toHaveBeenCalledWith("Mircea"));
  });

  it("Chat: autorul „owner” se arată cu numele afișat din snapshot", async () => {
    const ctx = await makeCtx();
    ctx.snap.ownerNume = "Mircea";
    ctx.snap.messages.push({
      n: 999, from: "owner", to: "toți", type: "info",
      text: "mesaj de la owner", at: "acum", acks: [],
    });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await waitFor(() => expect(screen.getAllByText("Mircea").length).toBeGreaterThanOrEqual(1));
  });

  it("HttpApi: owner/nume GET și POST; invitația cu completa=1", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      urls.push(String(url)); bodies.push(init?.body ? JSON.parse(init.body) : null);
      return { ok: true, json: async () => ({ nume: "Mircea", text: "invitație" }) };
    }));
    const api = new HttpApi();
    await api.setOwnerNume("Mircea");
    await api.getOwnerNume();
    await api.invitationText("s1", "h1", "rol", true, "", true);
    expect(urls[0]).toBe("http://127.0.0.1:8766/api/v1/owner/nume");
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/owner/nume");
    expect(bodies[0]).toMatchObject({ de: "owner", nume: "Mircea" });
    expect(urls[2]).toContain("completa=1");
  });
});
