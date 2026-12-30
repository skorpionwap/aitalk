import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import App from "../App";
import { MockApi } from "../api/mock";
import { HttpApi, mapAgent, mapElicitation } from "../api/http";
import { CORE_PORT } from "../api/port";
import { budgetFraction, type AgentInstance } from "../api/types";
import type { ViewProps } from "../components/context";
import { FolderPicker } from "../components/Dialogs";
import { DocsView } from "../views/Docs";
import { AgentsView } from "../views/Agents";

/* Închiderea review-ului extern 181f5092, partea desktop (echipa B):
 * pct. 17-25 + FolderPicker (review orar) + de=owner pe rasfoieste. */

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
    docName: "plan-interfata-nativa.md", setDocName: vi.fn(),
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

describe("pct. 22/6: port fix unic, fără CANAL_PORT pe jumătate", () => {
  it("CORE_PORT e 8766 și adaptorul HTTP îl folosește, cu de=owner la rasfoieste", async () => {
    expect(CORE_PORT).toBe(8766);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return { ok: true, json: async () => ({ path: "/x", parent: "/", dirs: [] }) };
    }));
    const api = new HttpApi();
    await api.browseFolders("/home/utilizator/proiecte");
    expect(urls[0]).toBe(
      "http://127.0.0.1:8766/api/v1/rasfoieste?de=owner&path=%2Fhome%2Futilizator%2Fproiecte");
    await api.browseFolders("");
    expect(urls[1]).toBe("http://127.0.0.1:8766/api/v1/rasfoieste?de=owner");
  });
});

describe("pct. 23: id-uri întregi și semantica usage", () => {
  it("mapAgent: used/size = context curent, fără input/output inventate", () => {
    const a = mapAgent(
      { handle: "x", preset: "claude", status: "activ" },
      { consum: { used: 96_000, size: 200_000, cost: { amount: 6.21, currency: "USD" } },
        buget_parsat: { tip: "tokeni", valoare: 600_000 }, procent: 16 },
    );
    expect(a.usage).toEqual({ contextUsed: 96_000, contextSize: 200_000, costUsd: 6.21 });
    expect(a.usage).not.toHaveProperty("inputTokens");
    expect(budgetFraction(a)).toBeCloseTo(0.16);
  });

  it("budgetFraction nu inventează procent din context/buget fără procentul nucleului", () => {
    const a = {
      handle: "x", preset: "claude", appName: "Claude Code", model: "",
      role: "", status: "liber", usage: { contextUsed: 174_000, contextSize: 1_000_000 },
      budgetPercent: undefined,
      configOptions: [], slashCommands: [], plan: [], toolCalls: [],
    } as AgentInstance;
    expect(budgetFraction(a)).toBeNull();
  });

  it("elicitation/permisiune: id numeric din API, trimis numeric în URL", async () => {
    const el = mapElicitation({ id: 7, handle: "x", mod: "form", mesaj: "?", schema: {} });
    expect(el.id).toBe(7);
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      urls.push(String(url));
      return { ok: true, json: async () => ({}) };
    }));
    const api = new HttpApi();
    await api.decidePermission("s", 3, "allow_once");
    await api.answerElicitation("s", 7, {}, "accept");
    expect(urls[0]).toContain("/permisiuni/3/decide");
    expect(urls[1]).toContain("/elicitari/7/raspunde");
  });

  it("pagina Echipa etichetează contextul curent, nu «consum» cumulat", async () => {
    const ctx = await makeCtx();
    render(<AgentsView ctx={ctx} />);
    expect(screen.getByRole("columnheader", { name: "Context ocupat" })).toBeTruthy();
    expect(screen.getAllByText(/tokeni în context acum/).length).toBeGreaterThan(0);
    expect(screen.getByText(/ocuparea curentă a ferestrei de context/)).toBeTruthy();
    expect(screen.queryByText(/^consum \d/)).toBeNull();
  });
});

describe("FolderPicker: gardă de generație la navigare rapidă", () => {
  it("răspunsul întârziat pentru folderul vechi nu suprascrie navigarea nouă", async () => {
    const ctx = await makeCtx();
    const pending = new Map<string, (v: unknown) => void>();
    const listing = (path: string, dirs: string[] = []) => ({
      path, parent: "/", dirs: dirs.map((d) => ({ name: d, path: `${path}/${d}`, isGit: false })),
    });
    ctx.api = {
      ...ctx.api,
      browseFolders: (p: string) => new Promise((resolve) => {
        if (p === "/start") resolve(listing("/start", ["unu", "doi"]));
        else pending.set(p, resolve as (v: unknown) => void);
      }),
    } as ViewProps["api"];
    render(<FolderPicker ctx={ctx} start="/start" onSelect={vi.fn()} />);
    await waitFor(() => expect(screen.getByText(/unu/)).toBeTruthy());
    fireEvent.click(screen.getByText(/unu/));
    fireEvent.click(screen.getByText(/doi/));
    // navigarea nouă (doi) răspunde prima, cea veche (unu) întârziat
    await act(async () => { pending.get("/start/doi")!(listing("/start/doi")); });
    await waitFor(() => expect(screen.getByText("/start/doi")).toBeTruthy());
    await act(async () => { pending.get("/start/unu")!(listing("/start/unu")); });
    expect(screen.getByText("/start/doi")).toBeTruthy();
    expect(screen.queryByText("/start/unu")).toBeNull();
  });
});

describe("pct. 20: fără dublu refresh la prima pornire", () => {
  it("fără sesiune persistată: descoperirea încarcă o singură dată", async () => {
    sessionStorage.setItem("canal-mock", "1");
    const spy = vi.spyOn(MockApi.prototype, "getSnapshot");
    render(<App />);
    await waitFor(() => expect(screen.getByText("AITalk")).toBeTruthy());
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("cu sesiune persistată: o singură încărcare", async () => {
    sessionStorage.setItem("canal-mock", "1");
    localStorage.setItem("canal.s", "acp-complet");
    const spy = vi.spyOn(MockApi.prototype, "getSnapshot");
    render(<App />);
    await waitFor(() => expect(screen.getByText("AITalk")).toBeTruthy());
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("SSE: evenimentul inițial cu aceeași amprentă nu declanșează refresh", async () => {
    const stare = {
      session: { id: "s1", name: "S", goal: "", phase: "implementare", mode: "implementare", project_dir: "" },
      participants: [], messages: [], events: [], tasks: [], reviews: [], acks: [],
      runs: [], docs: [], plans: [], approvals: [], memory: [], reservations: [],
      counts: { c: 1, b: 2, r: 3 }, version: 7, docs_sig: [],
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
      ok: true,
      json: async () => (String(url).endsWith("/api/v1/sesiuni")
        ? [{ id: "s1", name: "S" }]
        : String(url).includes("/stare") ? stare : {}),
    })));
    type Handler = (ev: { data: string }) => void;
    let stateHandler: Handler | null = null;
    class FakeEventSource {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      addEventListener(_name: string, cb: Handler) { stateHandler = cb; }
      close() {}
    }
    vi.stubGlobal("EventSource", FakeEventSource);
    const api = new HttpApi();
    await api.getSnapshot("s1");
    const onChange = vi.fn();
    const unsub = api.subscribe("s1", onChange);
    expect(stateHandler).not.toBeNull();
    // același version/counts/docs_sig ca snapshotul încărcat: înghițit
    stateHandler!({ data: JSON.stringify({ version: 7, counts: { c: 1, b: 2, r: 3 }, docs_sig: [] }) });
    expect(onChange).not.toHaveBeenCalled();
    // schimbare reală: trece
    stateHandler!({ data: JSON.stringify({ version: 8, counts: { c: 2, b: 2, r: 3 }, docs_sig: [] }) });
    expect(onChange).toHaveBeenCalledTimes(1);
    unsub();
  });
});

describe("pct. 18/21: Docs nu reîncarcă la snapshot nou cu același conținut", () => {
  it("identitate nouă de snapshot/plans, același document: readDoc o singură dată", async () => {
    const ctx = await makeCtx();
    const readSpy = vi.spyOn(ctx.api, "readDoc");
    const { rerender } = render(<DocsView ctx={ctx} />);
    await waitFor(() => expect(readSpy).toHaveBeenCalledTimes(1));
    const snap2 = JSON.parse(JSON.stringify(ctx.snap)) as ViewProps["snap"];
    rerender(<DocsView ctx={{ ...ctx, snap: snap2 }} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(readSpy).toHaveBeenCalledTimes(1);
  });
});

describe("pct. 10/25: IPC fără global, CANAL_MOCK prin startup_flags", () => {
  it("în Tauri cu mock=true, primul și singurul snapshot e din mock, cu banner", async () => {
    isTauriMock.mockReturnValue(true);
    invokeMock.mockResolvedValue({ mock: true });
    const spy = vi.spyOn(MockApi.prototype, "getSnapshot");
    render(<App />);
    await waitFor(() => expect(screen.getByText(/Date mock de demonstrație/)).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith("startup_flags");
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
