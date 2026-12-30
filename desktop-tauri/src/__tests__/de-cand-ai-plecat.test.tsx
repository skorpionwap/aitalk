import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { LucruView } from "../views/Lucru";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { AbsenceSummary, Snapshot } from "../api/types";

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

async function makeCtx(apiOverrides?: Record<string, unknown>, viewOverrides?: Partial<ViewProps>): Promise<ViewProps> {
  const api = new MockApi();
  if (apiOverrides) Object.assign(api, apiOverrides);
  const snap: Snapshot = await api.getSnapshot();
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

const SUMMARY: AbsenceSummary = {
  deLa: "2026-12-29T20:00:00+02:00",
  decizii: [{ n: 112, de: "owner", text: "Implementăm toate ideile din brainstorming #7" }],
  sarciniTerminate: [{ id: "R1", titlu: "Garda cd reparată", pista: "codex", dovada: "21/21 OK" }],
  blocaje: [{ n: 173, de: "claude-sonnet", text: "Hook-ul blochează editările" }],
  permisiuni: [{ id: 9, handle: "zcode", titlu: "pytest tests/", stare: "expirat" }],
  livrariEsuate: [{ n: 192, handle: "codex", motiv: "cota", reiaDupa: "2027-01-27T22:35:00+02:00" }],
};

describe("T3 — Cardul «De când ai plecat» (Lucru.tsx)", () => {
  it("apare după o absență peste prag, arată toate cele 5 categorii, sare la sursă și nu revine după închidere", async () => {
    const getAbsenceSummary = vi.fn().mockResolvedValue(SUMMARY);
    const jumpMsg = vi.fn();
    const goTab = vi.fn();
    const ctx = await makeCtx({ getAbsenceSummary }, { jumpMsg, goTab });

    const acumO_Ora = new Date(Date.now() - 60 * 60_000).toISOString();
    localStorage.setItem("canal.absentaPragMin", "15");
    localStorage.setItem(`canal.absentaUltim.${ctx.sid}`, acumO_Ora);

    const { unmount } = render(
      <LucruView ctx={ctx} mod="flux" onMod={vi.fn()} agent={null} onAgent={vi.fn()} />
    );

    const card = await screen.findByTestId("de-cand-ai-plecat");
    expect(getAbsenceSummary).toHaveBeenCalledWith(ctx.sid, acumO_Ora);
    expect(card.textContent).toContain("Implementăm toate ideile");
    expect(card.textContent).toContain("R1");
    expect(card.textContent).toContain("21/21 OK");
    expect(card.textContent).toContain("Hook-ul blochează editările");
    expect(card.textContent).toContain("pytest tests/");
    expect(card.textContent).toContain("codex");

    // Fiecare rând sare la sursă
    fireEvent.click(screen.getByTestId("absenta-decizie-112"));
    expect(jumpMsg).toHaveBeenCalledWith(112);

    fireEvent.click(screen.getByTestId("absenta-sarcina-R1"));
    expect(goTab).toHaveBeenCalledWith("tablou");

    fireEvent.click(screen.getByTestId("absenta-blocaj-173"));
    expect(jumpMsg).toHaveBeenCalledWith(173);

    fireEvent.click(screen.getByTestId("absenta-livrare-192-codex"));
    expect(jumpMsg).toHaveBeenCalledWith(192);

    // Închidere: dispare și NU revine la remount (până la următoarea absență peste prag)
    fireEvent.click(screen.getByTestId("de-cand-ai-plecat-inchide"));
    expect(screen.queryByTestId("de-cand-ai-plecat")).toBeNull();

    unmount();
    getAbsenceSummary.mockClear();
    render(<LucruView ctx={ctx} mod="flux" onMod={vi.fn()} agent={null} onAgent={vi.fn()} />);
    expect(screen.queryByTestId("de-cand-ai-plecat")).toBeNull();
    expect(getAbsenceSummary).not.toHaveBeenCalled();
  });

  it("NU apare dacă absența e sub pragul din setări", async () => {
    const getAbsenceSummary = vi.fn().mockResolvedValue(SUMMARY);
    const ctx = await makeCtx({ getAbsenceSummary });
    localStorage.setItem("canal.absentaPragMin", "30");
    localStorage.setItem(`canal.absentaUltim.${ctx.sid}`, new Date(Date.now() - 5 * 60_000).toISOString());

    render(<LucruView ctx={ctx} mod="flux" onMod={vi.fn()} agent={null} onAgent={vi.fn()} />);
    expect(screen.queryByTestId("de-cand-ai-plecat")).toBeNull();
    expect(getAbsenceSummary).not.toHaveBeenCalled();
  });

  it("HttpApi folosește GET /api/v1/sesiuni/{sid}/absenta?de_la=… (#51)", async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => ({
        de_la: "2026-12-29T20:00:00Z",
        decizii: [{ n: 5, de: "owner", text: "ok" }],
        sarcini_terminate: [{ task: "R1", titlu: "Fix", pista: "a", dovada: "verde" }],
        blocaje: [],
        permisiuni: [],
        livrari_esuate: [{ n: 9, handle: "b", motiv: "cota", reia_dupa: "2026-12-30T01:00:00Z" }],
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();
    const res = await http.getAbsenceSummary("s1", "2026-12-29T20:00:00Z");
    expect(res?.decizii[0].n).toBe(5);
    expect(res?.sarciniTerminate[0]).toMatchObject({ id: "R1", dovada: "verde" });
    expect(res?.livrariEsuate[0]).toMatchObject({ n: 9, handle: "b", motiv: "cota" });
    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/v1/sesiuni/s1/absenta?de_la=");
  });
});
