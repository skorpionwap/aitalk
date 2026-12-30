import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { SetariView } from "../views/Rest";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { MemoryItem, Snapshot } from "../api/types";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function makeCtx(memory: MemoryItem[], apiOverrides?: Record<string, unknown>): Promise<ViewProps> {
  const api = new MockApi();
  if (apiOverrides) Object.assign(api, apiOverrides);
  const base = await api.getSnapshot();
  const snap: Snapshot = { ...base, memory };
  return {
    snap, api, sid: snap.session.id,
    act: async (fn) => { await fn(); },
    toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: "", setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
  };
}

const ITEMS: MemoryItem[] = [
  {
    id: 10, kind: "capcana", title: "Suitele Python cer poarta seriala si CANAL_DB izolat",
    text: "Ruleaza testele Python prin poarta seriala cu CANAL_DB scos din mediu ca sa nu polueze baza live.",
    author: "claude-sonnet", at: "2026-12-29T20:00:00+02:00",
    stare: "activa", ancora: "mesaj:44",
  },
  {
    id: 11, kind: "capcana", title: "Suitele Python cer poarta seriala fara CANAL_DB",
    text: "Ruleaza testele Python prin poarta seriala fara CANAL_DB in mediu ca sa nu polueze baza live.",
    author: "zcode", at: "2026-12-29T21:00:00+02:00",
    stare: "activa",
  },
  {
    id: 12, kind: "decizie", title: "Remote ramane nerestrictionat",
    text: "Accesul de la distanta nu primeste restrictii suplimentare.",
    author: "owner", at: "2026-12-29T21:30:00+02:00",
    stare: "de_reverificat", ancora: "fisier:docs/api-local.md#12#abcdef12",
  },
  {
    id: 13, kind: "decizie", title: "Panoul web a fost scos",
    text: "Interfata desktop Tauri ramane singura interfata.",
    author: "owner", at: "2026-12-21T10:00:00+02:00",
    stare: "arhivata",
  },
];

describe("C4 — Panoul de memorie (Rest.tsx)", () => {
  it("filtrează intrările după stare (activa, de_reverificat, arhivata, toate)", async () => {
    const ctx = await makeCtx(ITEMS);
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);

    fireEvent.click(screen.getByRole("tab", { name: /Memorie & Reguli/i }));

    fireEvent.click(screen.getByTestId("memorie-filtru-de_reverificat"));
    expect(screen.getByText("Remote ramane nerestrictionat")).toBeTruthy();
    expect(screen.queryByText("Panoul web a fost scos")).toBeNull();
    expect(screen.queryByText("Suitele Python cer poarta seriala fara CANAL_DB")).toBeNull();

    fireEvent.click(screen.getByTestId("memorie-filtru-arhivata"));
    expect(screen.getByText("Panoul web a fost scos")).toBeTruthy();
    expect(screen.queryByText("Remote ramane nerestrictionat")).toBeNull();

    fireEvent.click(screen.getByTestId("memorie-filtru-activa"));
    expect(screen.getByText("Suitele Python cer poarta seriala si CANAL_DB izolat")).toBeTruthy();
    expect(screen.queryByText("Panoul web a fost scos")).toBeNull();
  });

  it("sugerează duplicate lexicale dar nu le arhivează niciodată automat", async () => {
    const archiveMemory = vi.fn().mockResolvedValue({ arhivate: 0 });
    const verifyMemoryAnchors = vi.fn().mockResolvedValue({ verificate: 1, de_reverificat: [] });
    const ctx = await makeCtx(ITEMS, { archiveMemory, verifyMemoryAnchors });
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);

    fireEvent.click(screen.getByRole("tab", { name: /Memorie & Reguli/i }));

    const dupBox = screen.getByTestId("memorie-duplicate");
    expect(dupBox.textContent).toContain("#10");
    expect(dupBox.textContent).toContain("#11");
    expect(archiveMemory).not.toHaveBeenCalled();
    expect(verifyMemoryAnchors).not.toHaveBeenCalled();
  });

  it("arhivează în lot doar după selecție și confirmare explicită", async () => {
    const archiveMemory = vi.fn().mockResolvedValue({ arhivate: 2 });
    const ctx = await makeCtx(ITEMS, { archiveMemory });
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);

    fireEvent.click(screen.getByRole("tab", { name: /Memorie & Reguli/i }));

    fireEvent.click(screen.getByTestId("memorie-select-10"));
    fireEvent.click(screen.getByTestId("memorie-select-11"));

    // Prima apăsare doar cere confirmare
    fireEvent.click(screen.getByTestId("memorie-arhiveaza-lot"));
    expect(archiveMemory).not.toHaveBeenCalled();

    // A doua apăsare confirmă și trimite cererea
    fireEvent.click(screen.getByTestId("memorie-arhiveaza-lot"));
    await waitFor(() => expect(archiveMemory).toHaveBeenCalledTimes(1));
    expect(archiveMemory).toHaveBeenCalledWith(ctx.sid, [10, 11]);
  });

  it("verifică ancorele doar la clic explicit al owner-ului", async () => {
    const verifyMemoryAnchors = vi.fn().mockResolvedValue({ verificate: 2, de_reverificat: [12] });
    const ctx = await makeCtx(ITEMS, { verifyMemoryAnchors });
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);

    fireEvent.click(screen.getByRole("tab", { name: /Memorie & Reguli/i }));
    expect(verifyMemoryAnchors).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("memorie-verifica-ancore"));
    await waitFor(() => expect(verifyMemoryAnchors).toHaveBeenCalledTimes(1));
    expect(verifyMemoryAnchors).toHaveBeenCalledWith(ctx.sid);
  });

  it("HttpApi folosește rutele /api/v1/sesiuni/{sid}/memorie/{arhiveaza,verifica} (#51)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ arhivate: 2, verificate: 1, de_reverificat: [] }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();
    await http.archiveMemory("s1", [10, 11]);
    await http.verifyMemoryAnchors("s1");

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url1, opt1] = fetchMock.mock.calls[0];
    expect(url1).toContain("/api/v1/sesiuni/s1/memorie/arhiveaza");
    expect(opt1?.method).toBe("POST");
    expect(JSON.parse(String(opt1?.body))).toEqual({ de: "owner", ids: [10, 11] });

    const [url2, opt2] = fetchMock.mock.calls[1];
    expect(url2).toContain("/api/v1/sesiuni/s1/memorie/verifica");
    expect(opt2?.method).toBe("POST");
    expect(JSON.parse(String(opt2?.body))).toEqual({ de: "owner" });
  });
});
