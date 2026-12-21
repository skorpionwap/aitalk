import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { DeleteSessionDialog } from "../components/Dialogs";
import { SetariView } from "../views/Rest";

/* Lot 9 — arhiva sesiunilor șterse: documentele + rezumatul rămân, ștergerea
 * definitivă din arhivă e în doi pași. Contractul e în docs/api-local.md. */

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

describe("Lot 9: arhiva sesiunilor", () => {
  it("HttpApi: rutele arhivei conform contractului din docs/api-local.md", async () => {
    const urls: string[] = [];
    const bodies: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: { body?: string }) => {
      urls.push(String(url)); bodies.push(init?.body ? JSON.parse(init.body) : null);
      return { ok: true, json: async () => (urls.length === 1 ? [] : { ok: true }) };
    }));
    const api = new HttpApi();
    await api.arhiva("un/proiect");
    await api.arhivaDetaliu("id-1");
    await api.arhivaDocument("id-1", "doc.md");
    await api.arhivaSterge("id-1");
    expect(urls[0]).toBe("http://127.0.0.1:8766/api/v1/arhiva?proiect=un%2Fproiect");
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/arhiva/id-1");
    expect(urls[2]).toBe("http://127.0.0.1:8766/api/v1/arhiva/id-1/documente/doc.md");
    expect(urls[3]).toBe("http://127.0.0.1:8766/api/v1/arhiva/id-1/sterge");
    expect(bodies[3]).toMatchObject({ de: "owner" });
  });

  it("DeleteSessionDialog: spune că documentele și rezumatul rămân în arhivă", async () => {
    const ctx = await makeCtx();
    render(<DeleteSessionDialog ctx={ctx} sid="s1" name="Sesiunea veche" onDeleted={vi.fn()} />);
    expect(screen.getByText(/Rămân în arhivă/)).toBeTruthy();
    expect(screen.queryByText(/documentele ei, va fi ștearsă definitiv/)).toBeNull();
  });

  it("Setări: panoul Arhivă listează, deschide rezumatul și șterge definitiv în doi pași", async () => {
    const ctx = await makeCtx();
    const spySterge = vi.spyOn(ctx.api, "arhivaSterge").mockResolvedValue(undefined);
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    const panelHead = await screen.findByText(/📁 Arhivă sesiuni/);
    fireEvent.click(panelHead); // deschide <details>
    const entry = await screen.findByText(/Sesiune de probă ștearsă/);
    fireEvent.click(entry);
    await waitFor(() => expect(screen.getByText(/1 decizie înregistrată/)).toBeTruthy());
    fireEvent.click(screen.getByText(/📄 analiza.md/));
    await waitFor(() => expect(screen.getByText(/conținut arhivat/)).toBeTruthy());
    fireEvent.click(screen.getByText(/🗑 Șterge definitiv din arhivă/));
    // doi pași: primul click doar confirmă, al doilea șterge
    fireEvent.click(screen.getByText(/Sigur\? Șterge definitiv/));
    await waitFor(() => expect(spySterge).toHaveBeenCalledWith("test-arhiva-20261221-130000"));
  });
});
