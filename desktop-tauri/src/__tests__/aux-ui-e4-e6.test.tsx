import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { AgentsView } from "../views/Agents";
import { Chat } from "../views/Chat";
import { ConsumView } from "../views/Rest";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { BilantReport, Snapshot } from "../api/types";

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

async function makeCtx(snapPatch?: Partial<Snapshot>, apiOverrides?: Record<string, unknown>, viewOverrides?: Partial<ViewProps>): Promise<ViewProps> {
  const api = new MockApi();
  if (apiOverrides) Object.assign(api, apiOverrides);
  const base = await api.getSnapshot();
  const snap: Snapshot = { ...base, ...snapPatch };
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
    ...viewOverrides,
  };
}

describe("P5 UI — Consultant web ultimul contact (Agents.tsx)", () => {
  it("afișează «ultimul contact» al consultantului web din snapshot", async () => {
    const ctx = await makeCtx({ consultantUltimContact: new Date(Date.now() - 120_000).toISOString() });
    render(<AgentsView ctx={ctx} />);
    const el = screen.getByTestId("consultant-web-contact");
    expect(el.textContent).toMatch(/Consilier Web/i);
    expect(el.textContent).toMatch(/ultimul contact/i);
  });
});

describe("T4 UI — Buton «Întreabă-i pe toți» (Chat.tsx)", () => {
  it("deschide dialogul și trimite întrebarea oarbă la POST /api/v1/sesiuni/{sid}/intrebari (#51)", async () => {
    const createBlindQuestion = vi.fn().mockResolvedValue({ id: 7 });
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx(undefined, { createBlindQuestion }, { openDialog: (el) => { dialog = el; } });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);

    fireEvent.click(screen.getByLabelText("Destinatar"));
    fireEvent.click(await screen.findByTestId("intreaba-pe-toti-btn"));
    expect(dialog).not.toBeNull();

    const { getByTestId } = render(<>{dialog}</>);
    fireEvent.change(getByTestId("intrebare-oarba-text"), { target: { value: "Ce variantă alegem pentru cache?" } });
    fireEvent.change(getByTestId("intrebare-oarba-termen"), { target: { value: "5" } });
    fireEvent.click(getByTestId("intrebare-oarba-trimite"));

    await waitFor(() => expect(createBlindQuestion).toHaveBeenCalledTimes(1));
    expect(createBlindQuestion).toHaveBeenCalledWith(ctx.sid, "Ce variantă alegem pentru cache?", 5);

    // Verificare rută HttpApi (#51)
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ id: 7 }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();
    await http.createBlindQuestion("s1", "Întrebare?", 10);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/v1/sesiuni/s1/intrebari");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ de: "owner", text: "Întrebare?", termen_min: 10 });
  });
});

describe("C5 UI — Vedere «Bilanț» în Bugete & context (Rest.tsx)", () => {
  it("încarcă și afișează bilanțul (unelte, erori, tăceri, surse acoperite și neacoperit)", async () => {
    const report: BilantReport = {
      unelte: [{ nume: "canal_sync", apeluri: 42 }, { nume: "canal_acord", apeluri: 0, rarePrinDesign: true }],
      erori: 2,
      tacPeLivrari: 0.35,
      caracterePeTur: 1850,
      surseAcoperite: ["acp_tool_calls", "message_deliveries"],
      neacoperit: ["cli_direct"],
    };
    const getBilant = vi.fn().mockResolvedValue(report);
    const ctx = await makeCtx(undefined, { getBilant });
    render(<ConsumView ctx={ctx} />);

    fireEvent.click(screen.getByTestId("bilant-incarca"));
    await waitFor(() => expect(getBilant).toHaveBeenCalledWith(ctx.sid));

    const panel = screen.getByTestId("bilant-panel");
    expect(panel.textContent).toContain("canal_sync");
    expect(panel.textContent).toContain("42");
    expect(panel.textContent).toContain("rare prin design");
    expect(panel.textContent).toContain("cli_direct");
    expect(panel.textContent).toContain("35%");

    // Verificare rută HttpApi (#51)
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({
        unelte: { canal_sync: 10 },
        erori: 1,
        tac_pe_livrari: 0.25,
        caractere_pe_tur: 1200,
        surse_acoperite: ["acp_tool_calls"],
        neacoperit: ["cli"],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();
    const res = await http.getBilant("s1");
    expect(res?.erori).toBe(1);
    expect(res?.neacoperit).toEqual(["cli"]);
    expect((fetchMock.mock.calls[0][0] as string)).toContain("/api/v1/sesiuni/s1/bilant");
  });
});
