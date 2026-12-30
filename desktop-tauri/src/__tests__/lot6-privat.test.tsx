import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { Chat } from "../views/Chat";

/* Lot 6 partea 2 — mesaje private (#139/#147): butonul 🔒 e activ doar cu destinatar,
 * trimite `privat` la server, iar mesajele private poartă eticheta „🔒 privat”. */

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

describe("Lot 6 partea 2: mesaje private în composer și chat", () => {
  it("butonul 🔒 e dezactivat la „toți” și activ cu destinatar; trimite privat=true", async () => {
    const ctx = await makeCtx();
    const spy = vi.spyOn(ctx.api, "postMessage").mockResolvedValue(undefined);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const btn = await screen.findByRole("button", { name: /Mesaj privat/ });
    expect((btn as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Destinatar"));
    fireEvent.click(await screen.findByTestId("dest-opt-claude-acp"));
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    fireEvent.change(screen.getByPlaceholderText(/Scrie ca owner/), { target: { value: "numai pentru tine" } });
    fireEvent.keyDown(screen.getByPlaceholderText(/Scrie ca owner/), { key: "Enter" });
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid,
      expect.stringContaining("numai pentru tine"), "info", "claude-acp",
      undefined, "owner", expect.any(String), true));
  });

  it("mesajul privat primește eticheta „🔒 privat”", async () => {
    const ctx = await makeCtx();
    ctx.snap.messages.push({
      n: 999, from: "owner", to: "claude-acp", type: "info",
      text: "detaliu confidential, numai între noi", at: "acum", acks: [], privat: true,
    });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/detaliu confidential/)).toBeTruthy());
    expect(screen.getByTitle(/îl vedeți doar autorul, destinatarul și owner-ul/)).toBeTruthy();
  });

  it("MockApi: mesajul privat păstrează marca la căutare", async () => {
    const api = new MockApi();
    await api.postMessage("s", "strict între noi", "info", "claude-acp", undefined, "owner", undefined, true);
    const r = await api.searchMessages("s", { q: "strict" });
    expect(r.rezultate[0].privat).toBe(true);
  });
});
