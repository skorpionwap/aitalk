import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { mapAgent } from "../api/http";
import type { ViewProps } from "../components/context";
import { AgentsView } from "../views/Agents";

/* Lot 11+ — cota contului pe rândul echipei: ferestre cu procent și ora de reset,
 * date de la adaptorul Claude (zcode/opencode nu o anunță — fără chip). */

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

describe("Lot 11+: cota contului în echipa live", () => {
  it("mapAgent: cota ferestre + ts ajung pe instanță; fără cota rămâne undefined", () => {
    const a = mapAgent({ handle: "h", preset: "claude", cota: { ferestre: [
      { id: "5h", eticheta: "Fereastra de 5 ore", procent: 62.4, reset: "2026-12-21T18:00:00Z" },
      { id: "sapt", eticheta: "Săptămânală", procent: null, reset: "" },
    ], ts: "acum" } });
    expect(a.cota?.ferestre[0]).toMatchObject({ id: "5h", eticheta: "Fereastra de 5 ore", procent: 62.4, reset: "2026-12-21T18:00:00Z" });
    expect(a.cota?.ferestre[1].procent).toBeNull();
    expect(a.cota?.ts).toBe("acum");
    const b = mapAgent({ handle: "h", preset: "opencode" });
    expect(b.cota).toBeUndefined();
  });

  it("Echipa: chip-ul cotei arată procentul rotunjit și ora locală de reset", async () => {
    const ctx = await makeCtx();
    render(<AgentsView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText(/Fereastra de 5 ore \(Pro\): 62%/)).toBeTruthy());
  });
});
