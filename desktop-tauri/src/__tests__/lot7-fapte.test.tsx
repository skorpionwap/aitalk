import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { mapAgent } from "../api/http";
import type { ViewProps } from "../components/context";
import { AcumView } from "../views/Acum";
import { AgentsView } from "../views/Agents";

/* Lot 7 — rândul de fapte per agent: tur în curs, unealta curentă, ultimul semn.
 * Doar fapte măsurate din nucleu, fără interpretare (decizia D2 din #48). */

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

describe("Lot 7: fapte de activitate per agent", () => {
  it("mapAgent: tur_de/unealta/ultim_contact ajung pe instanță", () => {
    const a = mapAgent({ handle: "h", preset: "claude", trezire: "mereu",
      tur_de: "2026-12-21T12:00:00", unealta: "Edit", ultim_contact: "2026-12-21T12:05:00" });
    expect(a.turDe).toBe("2026-12-21T12:00:00");
    expect(a.unealta).toBe("Edit");
    expect(a.ultimContact).toBe("2026-12-21T12:05:00");
    const b = mapAgent({ handle: "h", preset: "claude" });
    expect(b.turDe).toBeUndefined();
    expect(b.unealta).toBeUndefined();
  });

  it("Acum: echipa live arată „tur în curs” pentru agentul activ", async () => {
    const ctx = await makeCtx();
    render(<AcumView ctx={ctx} />);
    await waitFor(() => expect(screen.getAllByText(/tur în curs/).length).toBeGreaterThanOrEqual(1));
  });

  it("AgentsView: cardul agentului arată faptele", async () => {
    const ctx = await makeCtx();
    render(<AgentsView ctx={ctx} />);
    await waitFor(() => expect(screen.getAllByText(/tur în curs/).length).toBeGreaterThanOrEqual(1));
  });
});
