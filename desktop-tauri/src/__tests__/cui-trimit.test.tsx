import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { Chat } from "../views/Chat";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import type { DeliveryPreviewItem, Snapshot } from "../api/types";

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

async function makeCtx(previewItems: DeliveryPreviewItem[], apiOverrides?: Record<string, unknown>): Promise<ViewProps> {
  const api = new MockApi();
  const previewDelivery = vi.fn().mockResolvedValue(previewItems);
  Object.assign(api, { previewDelivery }, apiOverrides);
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
  };
}

const PREVIEW: DeliveryPreviewItem[] = [
  { handle: "claude-acp", acum: true, motiv: "owner", context: "42k/200k" },
  { handle: "muse", acum: true, motiv: "owner", context: "18k/128k" },
  { handle: "opencode-verifier", acum: false, motiv: "doar chemat", context: "90k/100k" },
];

describe("T2 — «Cui trimit» sub caseta de mesaj (Chat.tsx)", () => {
  it("arată pastilele înainte de trimitere; fără atingere trimite fără «doar» (comportament neschimbat)", async () => {
    const postMessage = vi.fn().mockResolvedValue(undefined);
    const ctx = await makeCtx(PREVIEW, { postMessage });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);

    const strip = await screen.findByTestId("cui-trimit");
    expect(strip.textContent).toContain("claude-acp");
    expect(strip.textContent).toContain("42k/200k");
    expect(strip.textContent).toContain("muse");

    const ta = screen.getByPlaceholderText(/Scrie ca owner/i);
    fireEvent.change(ta, { target: { value: "Salut echipa" } });
    fireEvent.click(screen.getByRole("button", { name: /Trimite mesajul/i }));

    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    // Fără atingere: al 10-lea parametru (doar) nu e trimis
    expect(postMessage.mock.calls[0][9]).toBeUndefined();
  });

  it("scoaterea unei pastile schimbă «doar» la trimitere; adăugarea uneia o include", async () => {
    const postMessage = vi.fn().mockResolvedValue(undefined);
    const ctx = await makeCtx(PREVIEW, { postMessage });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);

    const pillMuse = await screen.findByTestId("cui-trimit-muse");
    expect(pillMuse.getAttribute("aria-pressed")).toBe("true");
    // Scoate muse
    fireEvent.click(pillMuse);
    expect(pillMuse.getAttribute("aria-pressed")).toBe("false");

    const ta = screen.getByPlaceholderText(/Scrie ca owner/i);
    fireEvent.change(ta, { target: { value: "Doar pentru Claude" } });
    fireEvent.click(screen.getByRole("button", { name: /Trimite mesajul/i }));

    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    expect(postMessage.mock.calls[0][9]).toEqual(["claude-acp"]);
  });

  it("HttpApi folosește POST /api/v1/sesiuni/{sid}/livrare/previzualizare cu textul în corp (#51)", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
      ok: true,
      json: async () => ([{ handle: "claude-acp", acum: true, motiv: "owner", context: "10k/200k" }]),
    }));
    vi.stubGlobal("fetch", fetchMock);
    const http = new HttpApi();

    const items = await http.previewDelivery("s1", "toți", "text secret de previzualizat", "info", "owner");
    expect(items).toEqual([{ handle: "claude-acp", acum: true, motiv: "owner", context: "10k/200k" }]);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/api/v1/sesiuni/s1/livrare/previzualizare");
    expect(url).not.toContain("text secret"); // niciodată în query string (#51)
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      de: "owner", catre: "toți", text: "text secret de previzualizat", tip: "info",
    });

    await http.postMessage("s1", "salut", "info", "toți", undefined, "owner", undefined, false, undefined, ["claude-acp"]);
    const [url2, init2] = fetchMock.mock.calls[1];
    expect(url2).toContain("/api/v1/sesiuni/s1/mesaje");
    expect(JSON.parse(String(init2?.body)).doar).toEqual(["claude-acp"]);
  });
});
