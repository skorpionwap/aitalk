import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { SelectionCommentDialog } from "../components/Dialogs";
import { DocsView } from "../views/Docs";

/* Lot 3 — comentarii adunate pe documente obișnuite (#48/#97): comentariul se
 * salvează pe document (nu mai postează fiecare observație în canal), „📨 Cere
 * review” le trimite pe toate într-un singur mesaj. */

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
    docName: "analiza-acp-v1.md", setDocName: vi.fn(),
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

describe("Lot 3: fluxul comentariilor pe documente obișnuite", () => {
  it("MockApi: adăugat → deschis; „Cere review” trimite odată și le marchează „trimis”", async () => {
    const api = new MockApi();
    await api.addDocComment("s", "analiza-acp-v1.md", { anchor: "sec-x", title: "X", text: "privit" });
    let list = await api.docComments("s", "analiza-acp-v1.md");
    expect(list.map((c) => c.status)).toEqual(["deschis", "deschis"]);

    const r = await api.requestDocReview("s", "analiza-acp-v1.md", "owner", "uită-te la X");
    expect(r.trimise).toBe(2);
    list = await api.docComments("s", "analiza-acp-v1.md");
    expect(list.every((c) => c.status === "trimis")).toBe(true);
    // exact un mesaj de „Cere review” în chat, chiar dacă cerem din nou
    const r2 = await api.requestDocReview("s", "analiza-acp-v1.md");
    expect(r2.trimise).toBe(0);
    const msgs = (await api.getSnapshot()).messages.filter((m) => m.text.includes("Cere review"));
    expect(msgs.length).toBe(1);
  });

  it("SelectionCommentDialog pe document non-plan: salvează comentariul, NU postează în canal", async () => {
    const ctx = await makeCtx();
    const spyAdd = vi.spyOn(ctx.api, "addDocComment").mockResolvedValue({
      id: 9, docName: "analiza-acp-v1.md", sectionAnchor: "sec-intro", sectionTitle: "Intro",
      author: "owner", text: "privit", status: "deschis", ts: "acum",
    });
    const spyPost = vi.spyOn(ctx.api, "postMessage");
    const onDone = vi.fn();
    render(<SelectionCommentDialog ctx={ctx} docName="analiza-acp-v1.md" plan={null}
      anchor="sec-intro" sectionTitle="Intro" quote="negociere cinstită" from="owner" onDone={onDone} />);
    fireEvent.change(screen.getByPlaceholderText(/Scrie observația/i), { target: { value: "privit" } });
    fireEvent.click(screen.getByText("💾 Salvează comentariul"));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(spyAdd).toHaveBeenCalledWith(ctx.sid, "analiza-acp-v1.md",
      expect.objectContaining({ anchor: "sec-intro", title: "Intro", text: "privit" }), "owner");
    expect(spyPost).not.toHaveBeenCalled();
  });

  it("DocsView pe document non-plan: arată comentariile, chip „trimis” și butonul „Cere review”", async () => {
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx({ openDialog: (el: React.ReactNode) => { dialog = el; } });
    const spyReview = vi.spyOn(ctx.api, "requestDocReview").mockResolvedValue({ n: 1, trimise: 1 });
    render(<DocsView ctx={ctx} />);
    await waitFor(() => expect(screen.getByText(/📨 Cere review \(1\)/)).toBeTruthy());
    // cardul comentariului deschis din seed
    await waitFor(() => expect(screen.getByText(/Exemplu de comentariu salvat local/)).toBeTruthy());
    fireEvent.click(screen.getByText(/📨 Cere review \(1\)/));
    expect(dialog).toBeTruthy();
    render(dialog);
    fireEvent.click(await screen.findByText("📨 Trimite review"));
    await waitFor(() => expect(spyReview).toHaveBeenCalledWith(ctx.sid, "analiza-acp-v1.md", "owner", undefined));
  });

  it("HttpApi.docComments mapează contractul (#97) pe câmpuri camelCase", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => [{ id: 3, doc_name: "a.md", section_anchor: "sec-intro", section_title: "Intro",
        quote: "q", author: "owner", text: "t", status: "trimis", ts: "acum" }],
    })));
    const api = new HttpApi();
    const list = await api.docComments("s1", "a.md");
    const u = vi.mocked(fetch).mock.calls[0][0] as string;
    expect(u).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/documente/a.md/comentarii");
    expect(list[0]).toMatchObject({ id: 3, docName: "a.md", sectionAnchor: "sec-intro", status: "trimis" });
  });
});
