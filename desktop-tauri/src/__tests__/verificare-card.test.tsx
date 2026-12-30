import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { BoardView } from "../views/Board";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { AgentInstance, Snapshot, Task } from "../api/types";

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

async function makeCtx(tasks: Task[], agents: AgentInstance[], apiOverrides?: Record<string, unknown>): Promise<ViewProps> {
  const api = new MockApi();
  if (apiOverrides) Object.assign(api, apiOverrides);
  const base = await api.getSnapshot();
  const snap: Snapshot = { ...base, tasks, agents };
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

function fakeAgent(handle: string, preset: AgentInstance["preset"], model: string): AgentInstance {
  return {
    handle, preset, appName: preset, model, role: "dev", status: "liber",
    configOptions: [], slashCommands: [], plan: [], toolCalls: [], usage: {},
  };
}

describe("V5 — Cardul sarcinii: autor → verificator (Board.tsx)", () => {
  it("arată modelele celor doi, contractul, «preluat», ștampila și filtrează «Trimite la alt model» doar pe modele diferite", async () => {
    const sendTaskVerification = vi.fn().mockResolvedValue({ verificator: "gemini-rev" });
    const agents = [
      fakeAgent("claude-autor", "claude", "claude-sonnet-4"),
      fakeAgent("claude-clona", "claude", "claude-sonnet-4"),   // același model → EXCLUS
      fakeAgent("gemini-rev", "antigravity", "gemini-4-neon"),  // model diferit → INCLUS
      fakeAgent("glm-rev", "zcode", "glm-5.3-flash"),           // model diferit → INCLUS
    ];
    const marked: Task = {
      id: "T-VER", title: "Export CSV", lane: "claude-autor", state: "de_verificat",
      dependsOn: [], blockedBy: [], reviewNs: [], history: [], notes: [],
      verificare: {
        livrabil: "fișier export CSV cu antet",
        dovadaCeruta: "python3 -m unittest test_export",
        preluatDe: "claude-autor",
        autor: "claude-autor",
        verificator: "gemini-rev",
        fisiere: ["lib/export.py"],
        comanda: "python3 -m unittest test_export",
        stampila: "confirmat",
        commit: "abc1234",
      },
    };
    const unmarked: Task = {
      id: "T-SIMPLU", title: "Sarcină simplă", lane: "claude-autor", state: "in_lucru",
      dependsOn: [], blockedBy: [], reviewNs: [], history: [], notes: [],
    };

    const ctx = await makeCtx([marked, unmarked], agents, { sendTaskVerification });
    render(<BoardView ctx={ctx} />);

    // Sarcina marcată: card complet cu modele, contract, preluat, ștampilă
    const card = screen.getByTestId("verificare-card-T-VER");
    expect(card.textContent).toContain("claude-sonnet-4");
    expect(card.textContent).toContain("gemini-4-neon");
    expect(card.textContent).toContain("fișier export CSV cu antet");
    expect(card.textContent).toContain("python3 -m unittest test_export");
    expect(screen.getByTestId("verificare-preluat-T-VER").textContent).toMatch(/preluat/i);
    expect(screen.getByTestId("verificare-stampila-T-VER").textContent).toMatch(/confirmat/i);

    // «Trimite la alt model» listează DOAR modele diferite (exclude claude-autor și claude-clona)
    const select = screen.getByTestId("verificare-select-T-VER") as HTMLSelectElement;
    const optValues = Array.from(select.options).map((o) => o.value);
    expect(optValues).toContain("gemini-rev");
    expect(optValues).toContain("glm-rev");
    expect(optValues).not.toContain("claude-autor");
    expect(optValues).not.toContain("claude-clona");

    fireEvent.change(select, { target: { value: "glm-rev" } });
    fireEvent.click(screen.getByTestId("verificare-trimite-T-VER"));
    await waitFor(() => expect(sendTaskVerification).toHaveBeenCalledTimes(1));
    expect(sendTaskVerification).toHaveBeenCalledWith(ctx.sid, "T-VER", "glm-rev");

    // Sarcina nemarcată arată ca azi (fără card de verificare)
    expect(screen.queryByTestId("verificare-card-T-SIMPLU")).toBeNull();
  });

  it("HttpApi folosește rutele /api/v1/sesiuni/{sid}/tasks/{task}/verificare (#51)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({
        livrabil: "x", dovada_ceruta: "y", preluat_de: "a", autor: "a",
        fisiere: ["a.py"], comanda: "pytest", stampila: "expirat", verificator: "b",
      }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();

    const v = await http.getTaskVerification("s1", "T-VER");
    expect(v?.stampila).toBe("expirat");
    expect(v?.dovadaCeruta).toBe("y");

    await http.sendTaskVerification("s1", "T-VER", "b");

    const [url1] = fetchMock.mock.calls[0];
    expect(url1).toContain("/api/v1/sesiuni/s1/tasks/T-VER/verificare");
    const [url2, init2] = fetchMock.mock.calls[1];
    expect(url2).toContain("/api/v1/sesiuni/s1/tasks/T-VER/verificare/trimite");
    expect(init2?.method).toBe("POST");
    expect(JSON.parse(String(init2?.body))).toEqual({ de: "owner", verificator: "b" });
  });
});
