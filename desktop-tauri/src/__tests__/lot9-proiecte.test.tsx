import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { SetariView } from "../views/Rest";

/* Lot 9 — proiecte: înregistrare cu folder existent (validat de nucleu),
 * listă cu sesiuni/arhive/memorii, deînregistrare doar fără sesiuni. */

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

describe("Lot 9: proiecte înregistrate", () => {
  it("HttpApi: rutele de proiecte conform contractului", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      urls.push(String(url)); bodies.push(init?.body ? JSON.parse(init.body) : null);
      return { ok: true, json: async () => (urls.length === 1 ? [] : { dir: "/x", nume: "X" }) };
    }));
    const api = new HttpApi();
    await api.proiecte();
    await api.proiectAdauga("/x", "X");
    await api.proiectSterge("/x");
    expect(urls[0]).toBe("http://127.0.0.1:8766/api/v1/proiecte");
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/proiecte");
    expect(urls[2]).toBe("http://127.0.0.1:8766/api/v1/proiecte/sterge");
    expect(bodies[1]).toMatchObject({ de: "owner", dir: "/x", nume: "X" });
    expect(bodies[2]).toMatchObject({ de: "owner", dir: "/x" });
  });

  it("Setări: panoul Proiecte listează, înregistrează și deînregistrează", async () => {
    const ctx = await makeCtx();
    const spyAdauga = vi.spyOn(ctx.api, "proiectAdauga").mockResolvedValue({ dir: "/nou", nume: "Nou" });
    const spySterge = vi.spyOn(ctx.api, "proiectSterge").mockResolvedValue(undefined);
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    const head = await screen.findByText(/📁 Proiecte/);
    fireEvent.click(head);
    await waitFor(() => expect(screen.getByText(/Canal Agenti/)).toBeTruthy());
    // înregistrare: folder gol → atenție; cu folder → apel spre nucleu
    fireEvent.change(screen.getByPlaceholderText(/folderul proiectului/), { target: { value: "/nou" } });
    fireEvent.change(screen.getByPlaceholderText(/nume \(opțional\)/), { target: { value: "Nou" } });
    fireEvent.click(screen.getByText("+ Înregistrează"));
    await waitFor(() => expect(spyAdauga).toHaveBeenCalledWith("/nou", "Nou"));
    // deînregistrare în doi pași pe proiectul fără sesiuni
    fireEvent.click(screen.getByText(/🗑 Deînregistrează/));
    fireEvent.click(screen.getByText(/Sigur\?/));
    await waitFor(() => expect(spySterge).toHaveBeenCalledWith("/home/mircea/proiecte/canal-agenti"));
  });
});
