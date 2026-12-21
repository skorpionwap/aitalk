import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { Chat } from "../views/Chat";

/* Lot 4 — istoric pe fereastră, căutare în tot istoricul (fără diacritice),
 * fir de discuție, pagina mai veche (#97). */

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

const invokeMock = vi.mocked(invoke);
const isTauriMock = vi.mocked(isTauri);

async function makeCtx(snapOverride?: Partial<ViewProps["snap"]>,
  overrides: Partial<ViewProps> = {}): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap: snapOverride ? { ...snap, ...snapOverride } : snap,
    api, sid: snap.session.id,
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

describe("Lot 4: API-ul de căutare/fir/istoric în mock", () => {
  it("căutarea găsește fără diacritice („multumesc” → „mulțumesc”)", async () => {
    const api = new MockApi();
    await api.postMessage("s", "Bine, mulțumesc", "info", "toți");
    const r = await api.searchMessages("s", { q: "multumesc" });
    expect(r.rezultate.some((h) => h.text.includes("mulțumesc"))).toBe(true);
    expect(r.total).toBeGreaterThanOrEqual(1);
  });
  it("firul: rădăcina + răspunsurile, crescător", async () => {
    const api = new MockApi();
    const before = (await api.getSnapshot()).messages.length;
    await api.postMessage("s", "întrebare rădăcină", "întrebare", "toți");
    const root = (await api.getSnapshot()).messages[before].n;
    await api.postMessage("s", "răspuns", "info", "toți", root);
    const fir = await api.threadMessages("s", root);
    expect(fir.map((m) => m.text)).toEqual(["întrebare rădăcină", "răspuns"]);
  });
  it("messagesBefore: doar mesajele mai vechi, crescător", async () => {
    const api = new MockApi();
    const msgi = (await api.getSnapshot()).messages;
    expect(msgi.length).toBeGreaterThanOrEqual(2);
    const pagina = await api.messagesBefore("s", msgi[msgi.length - 1].n, 500);
    expect(pagina.every((m, i) => i === 0 || pagina[i - 1].n < m.n)).toBe(true);
    expect(pagina.every((m) => m.n < msgi[msgi.length - 1].n)).toBe(true);
  });
});

describe("Lot 4: interfața de chat pe fereastră + căutare", () => {
  it("„↑ Încarcă mai vechi” apare la fereastră și dispare după încărcare", async () => {
    const full = await new MockApi().getSnapshot();
    const ctx = await makeCtx({ messages: full.messages.slice(-3) });
    expect(ctx.snap.messages.length).toBe(3);
    expect(ctx.snap.counts.c).toBeGreaterThan(3);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const btn = await screen.findByText(/↑ Încarcă mai vechi/);
    expect(btn.textContent).toContain("rămân");
    fireEvent.click(btn);
    // o pagină reală de mock acoperă tot istoricul rămas → toate 125 încărcate → butonul dispare
    await waitFor(() => expect(screen.queryByText(/↑ Încarcă mai vechi/)).toBeNull(), { timeout: 4000 });
    expect(ctx.snap.messages.length).toBe(3); // snapshotul nu se mută; vechile trăiesc în starea chatului
  });

  it("Enter în căutare deschide panoul de rezultate; klik pe rezultat sare la mesaj", async () => {
    const ctx = await makeCtx();
    const hit = ctx.snap.messages[ctx.snap.messages.length - 1];
    const spy = vi.spyOn(ctx.api, "searchMessages").mockResolvedValue({
      total: 1, rezultate: [{ n: hit.n, ts: hit.at, from: hit.from, to: hit.to, type: hit.type, text: hit.text }],
    });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const input = screen.getByPlaceholderText(/Caută în tot istoricul/) as HTMLInputElement;
    fireEvent.change(input, { target: { value: "cuvânt" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(spy).toHaveBeenCalledWith(ctx.sid, expect.objectContaining({ q: "cuvânt", limita: 50 })));
    await waitFor(() => expect(screen.getByText(/1 rezultate în tot istoricul/)).toBeTruthy());
    fireEvent.click(screen.getByTitle("Potrivirea următoare"));
    // jump() curăță filtrele locale, deci și căutarea din input
    await waitFor(() => expect(input.value).toBe(""));
  });
});
