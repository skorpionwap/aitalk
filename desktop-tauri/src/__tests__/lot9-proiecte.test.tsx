import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { SetariView } from "../views/Rest";
import { AtribuieProiectDialog, NewSessionDialog, ProiecteManageDialog } from "../components/Dialogs";
import { grupeazaSesiuniPerProiect } from "../App";

/* Lot 9 — proiectele ca obiect (owner #345): sesiunea nouă te întreabă în ce proiect,
 * sesiunile apar grupate per proiect, iar gestionarea trăiește lângă sesiuni, nu în Setări. */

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

  it("grupeazaSesiuniPerProiect: cu nume → fără nume → fără proiect, la urmă", () => {
    const ses = [
      { id: "a", name: "A", closed: false, projectDir: "/p/alfa" },
      { id: "b", name: "B", closed: false, projectDir: "" },
      { id: "c", name: "C", closed: true, projectDir: "/x/vechi" },
      { id: "d", name: "D", closed: false, projectDir: "/p/alfa" },
    ];
    const grup = grupeazaSesiuniPerProiect(ses, (d) => (d === "/p/alfa" ? "Alfa" : ""));
    expect(grup.map((g) => g.dir)).toEqual(["/p/alfa", "/x/vechi", ""]);
    expect(grup[0].nume).toBe("Alfa");
    expect(grup[1].nume).toBe("vechi");
    expect(grup[2].nume).toBe("Fără proiect");
    expect(grup[0].sesiuni.map((s) => s.id)).toEqual(["a", "d"]);
    expect(grup[2].sesiuni.map((s) => s.id)).toEqual(["b"]);
  });

  it("Sesiune nouă: cere proiectul, iar „+ Proiect nou…” înregistrează și creează sesiunea în el", async () => {
    const ctx = await makeCtx();
    const spyAdauga = vi.spyOn(ctx.api, "proiectAdauga").mockResolvedValue({ dir: "/nou", nume: "Nou" });
    const spyCreate = vi.spyOn(ctx.api, "createSession").mockResolvedValue("sesiune-noua");
    render(<NewSessionDialog ctx={ctx} onCreated={vi.fn()} />);
    // pasul 1: selectul de proiect se umple din listă (Canal Agenti din mock)
    const selects = await screen.findAllByRole("combobox");
    const selProiect = selects.find((s) => Array.from(s.querySelectorAll("option")).some((o) => o.textContent?.includes("Canal Agenti")));
    expect(selProiect).toBeTruthy();
    // aleg „proiect nou”
    fireEvent.change(selProiect!, { target: { value: "__nou__" } });
    fireEvent.change(screen.getByPlaceholderText("cale existentă (validată de nucleu)"), { target: { value: "/nou" } });
    fireEvent.change(screen.getByPlaceholderText("ex. Canal Agenti"), { target: { value: "Nou" } });
    fireEvent.click(screen.getByText("Continuă →"));
    fireEvent.change(screen.getByPlaceholderText(/Ce trebuie rezolvat/), { target: { value: "să reparăm X" } });
    fireEvent.click(screen.getByText("Continuă →"));
    fireEvent.click(screen.getByText("Creează sesiunea"));
    await waitFor(() => expect(spyAdauga).toHaveBeenCalledWith("/nou", "Nou"));
    await waitFor(() => expect(spyCreate).toHaveBeenCalledWith("", "să reparăm X", "/nou", "implementare"));
  });

  it("AtribuieProiectDialog: sesiunea fără proiect primește unul existent", async () => {
    const ctx = await makeCtx();
    const spyUpdate = vi.spyOn(ctx.api, "updateSession").mockResolvedValue(undefined);
    render(<AtribuieProiectDialog ctx={ctx} sid="s1" nume="Sesiune orfană" />);
    const sel = await screen.findByRole("combobox");
    // primul proiect din listă e preselectat (Canal Agenti din mock)
    await waitFor(() => expect((sel as HTMLSelectElement).value).toBe("/home/utilizator/proiecte/canal-agenti"));
    fireEvent.click(screen.getByText("Atribuie"));
    await waitFor(() => expect(spyUpdate).toHaveBeenCalledWith("s1", { projectDir: "/home/utilizator/proiecte/canal-agenti" }));
  });

  it("ProiecteManageDialog: înregistrează și deînregistrează (mutat lângă sesiuni, din Setări)", async () => {
    const ctx = await makeCtx();
    const spyAdauga = vi.spyOn(ctx.api, "proiectAdauga").mockResolvedValue({ dir: "/nou", nume: "Nou" });
    const spySterge = vi.spyOn(ctx.api, "proiectSterge").mockResolvedValue(undefined);
    render(<ProiecteManageDialog ctx={ctx} />);
    await waitFor(() => expect(screen.getByText(/Canal Agenti/)).toBeTruthy());
    // înregistrare: folder gol → atenție; cu folder → apel spre nucleu
    fireEvent.click(screen.getByText("+ Înregistrează"));
    expect(screen.getByText(/Scrie folderul proiectului/)).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/folderul proiectului/), { target: { value: "/nou" } });
    fireEvent.change(screen.getByPlaceholderText(/nume \(opțional\)/), { target: { value: "Nou" } });
    fireEvent.click(screen.getByText("+ Înregistrează"));
    await waitFor(() => expect(spyAdauga).toHaveBeenCalledWith("/nou", "Nou"));
    // deînregistrare în doi pași pe proiectul fără sesiuni
    fireEvent.click(screen.getByText(/🗑 Deînregistrează/));
    fireEvent.click(screen.getByText(/Sigur\?/));
    await waitFor(() => expect(spySterge).toHaveBeenCalledWith("/home/utilizator/proiecte/canal-agenti"));
  });

  it("Setări: nu mai afișează panoul Proiecte (mutat în meniul de sesiuni)", async () => {
    const ctx = await makeCtx();
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    await screen.findByPlaceholderText("owner");
    expect(screen.queryByText(/📁 Proiecte/)).toBeNull();
  });
});
