import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { BoardView } from "../views/Board";

/* Lot 8 — dovada muncii: „gata” păstrează rularea + amprenta modificărilor,
 * logul rulării se vede apăsabil și poate fi șters de owner. */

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

describe("Lot 8: dovada muncii în tablou", () => {
  it("mapAgent rămâne sănătos și mockul poartă runPk + modificari în istoricul „facut”", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    const facut = snap.tasks.find((t) => t.state === "facut" && t.history.some((h) => h.runPk != null));
    expect(facut).toBeTruthy();
    const h = facut!.history.find((x) => x.runPk != null)!;
    expect(h.modificari?.commit).toBe("a1b2c3d");
    expect(h.modificari?.fisiere).toBe(6);
  });

  it("istoricul expandat arată „📄 log”, chip-ul de modificări și deschide logul", async () => {
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx({ openDialog: (el: React.ReactNode) => { dialog = el; } });
    const spyLog = vi.spyOn(ctx.api, "getRunLog").mockResolvedValue("test 1... OK\nOK (3 teste)");
    const spyDel = vi.spyOn(ctx.api, "deleteRunLog").mockResolvedValue(1);
    render(<BoardView ctx={ctx} />);
    // deschide istoricul sarcinii A1 („facut” cu runPk) și expandează
    const tid = screen.getByText("A1").closest(".task") as HTMLElement;
    fireEvent.click(tid.querySelector(".tt") as HTMLElement);
    const logBtn = await screen.findByText(/📄 log #7/);
    expect(screen.getByText(/🔖 a1b2c3d · 6 fișiere modificate/)).toBeTruthy();
    fireEvent.click(logBtn);
    expect(dialog).toBeTruthy();
    render(dialog);
    await waitFor(() => expect(spyLog).toHaveBeenCalledWith(ctx.sid, 7));
    await waitFor(() => expect(screen.getByText(/test 1\.\.\. OK/)).toBeTruthy());
    fireEvent.click(screen.getByText("🗑 Șterge logul"));
    await waitFor(() => expect(spyDel).toHaveBeenCalledWith(ctx.sid, 7));
    expect(ctx.toast).toHaveBeenCalled();
  });
});
