import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { Chat } from "../views/Chat";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { Message, Snapshot } from "../api/types";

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

async function makeCtx(messages: Message[], apiOverrides?: Record<string, unknown>): Promise<ViewProps> {
  const api = new MockApi();
  if (apiOverrides) Object.assign(api, apiOverrides);
  const base = await api.getSnapshot();
  const snap: Snapshot = { ...base, messages, counts: { ...base.counts, c: messages.length } };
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

describe("L4 — Starea livrării pe mesaj în chat (Chat.tsx)", () => {
  it("afișează toate cele 6 stări per agent și pune «Reîncearcă» doar la eșuat", async () => {
    const retryDelivery = vi.fn().mockResolvedValue({ reluate: 1 });
    const msg: Message = {
      n: 42,
      from: "owner",
      to: "toți",
      type: "info",
      text: "Verificați rezultatul final.",
      at: "2026-12-29T22:30:00+02:00",
      acks: [],
      livrari: [
        { handle: "ag-primit", status: "in_asteptare" },
        { handle: "ag-lucru", status: "in_lucru" },
        { handle: "ag-livrat", status: "livrat", rezultat: "raspuns" },
        { handle: "ag-tacut", status: "livrat", rezultat: "tacut" },
        { handle: "ag-cota", status: "esuat", motiv: "cota", reiaDupa: "2026-12-30T01:00:00+02:00" },
        { handle: "ag-esuat", status: "esuat", motiv: "timeout" },
      ],
    };
    const ctx = await makeCtx([msg], { retryDelivery });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);

    expect(screen.getByTestId("livrare-42-ag-primit").textContent).toContain("primit");
    expect(screen.getByTestId("livrare-42-ag-lucru").textContent).toContain("în lucru");
    expect(screen.getByTestId("livrare-42-ag-livrat").textContent).toContain("livrat");
    expect(screen.getByTestId("livrare-42-ag-tacut").textContent).toContain("tăcut");
    expect(screen.getByTestId("livrare-42-ag-cota").textContent).toContain("fără cotă până la 01:00");
    expect(screen.getByTestId("livrare-42-ag-esuat").textContent).toContain("eșuat");

    // «Reîncearcă» NU apare la primit / în lucru / livrat / tăcut
    expect(screen.queryByTestId("reincearca-42-ag-primit")).toBeNull();
    expect(screen.queryByTestId("reincearca-42-ag-lucru")).toBeNull();
    expect(screen.queryByTestId("reincearca-42-ag-livrat")).toBeNull();
    expect(screen.queryByTestId("reincearca-42-ag-tacut")).toBeNull();

    // «Reîncearcă» apare doar la cele două eșuate (cotă + timeout) și apelează retryDelivery
    fireEvent.click(screen.getByTestId("reincearca-42-ag-cota"));
    await waitFor(() => expect(retryDelivery).toHaveBeenCalledTimes(1));
    expect(retryDelivery).toHaveBeenCalledWith(ctx.sid, "ag-cota", 42);

    fireEvent.click(screen.getByTestId("reincearca-42-ag-esuat"));
    await waitFor(() => expect(retryDelivery).toHaveBeenCalledTimes(2));
    expect(retryDelivery).toHaveBeenCalledWith(ctx.sid, "ag-esuat", 42);
  });

  it("mesajele fără livrari nu randează rând gol de livrări", async () => {
    const msg: Message = {
      n: 7, from: "owner", to: "toți", type: "info", text: "Mesaj simplu",
      at: "2026-12-29T22:00:00+02:00", acks: [],
    };
    const ctx = await makeCtx([msg]);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(screen.queryByTestId("livrari-msg-7")).toBeNull();
  });

  it("HttpApi mapează livrari și trimite retry la POST /api/v1/sesiuni/{sid}/deliveries/retry (#51)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ({ reluate: 1 }),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();
    const res = await http.retryDelivery("s1", "claude-sonnet", 42);
    expect(res.reluate).toBe(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/v1/sesiuni/s1/deliveries/retry");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ de: "owner", handle: "claude-sonnet", n: 42 });
  });
});
