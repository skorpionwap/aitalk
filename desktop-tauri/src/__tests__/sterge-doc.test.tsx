import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { HttpApi } from "../api/http";
import type { ViewProps } from "../components/context";
import { DocsView } from "../views/Docs";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => ({ mock: false })),
  isTauri: vi.fn(() => false),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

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
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("R6 UI: ștergerea documentelor din sesiunea activă (#203)", () => {
  it("document obișnuit: cererea pleacă DOAR după confirmare în dialog", async () => {
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx({ openDialog: (el) => { dialog = el; } });
    const spyDel = vi.spyOn(ctx.api, "deleteDoc");

    render(<DocsView ctx={ctx} />);
    const btn = await screen.findByRole("button", { name: /^Șterge$/i });
    fireEvent.click(btn);
    expect(spyDel).not.toHaveBeenCalled();
    expect(dialog).toBeTruthy();

    render(dialog);
    fireEvent.click(await screen.findByRole("button", { name: /Șterge definitiv/i }));
    await waitFor(() => expect(spyDel).toHaveBeenCalledWith(ctx.sid, "analiza-acp-v1.md", false));
  });

  it("plan în revizie: cere confirmare separată (checkbox) înainte să trimită confirm_plan=true", async () => {
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx({
      docName: "plan-interfata-nativa.md",
      openDialog: (el) => { dialog = el; },
    });
    const spyDel = vi.spyOn(ctx.api, "deleteDoc");

    render(<DocsView ctx={ctx} />);
    const btn = await screen.findByRole("button", { name: /^Șterge$/i });
    fireEvent.click(btn);
    expect(spyDel).not.toHaveBeenCalled();
    expect(dialog).toBeTruthy();

    render(dialog);
    const confirmBtn = (await screen.findByRole("button", { name: /Șterge planul/i })) as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    const chk = screen.getByRole("checkbox");
    fireEvent.click(chk);
    expect(confirmBtn.disabled).toBe(false);

    fireEvent.click(confirmBtn);
    await waitFor(() => expect(spyDel).toHaveBeenCalledWith(ctx.sid, "plan-interfata-nativa.md", true));
  });

  it("HttpApi.deleteDoc folosește POST /api/v1/sesiuni/{sid}/documente/{nume}/sterge", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ sters: "a.md", planuri_abandonate: 1 }),
    })));
    const api = new HttpApi();
    await api.deleteDoc("s1", "a.md", true);
    const [url, init] = vi.mocked(fetch).mock.calls[0];
    expect(url).toBe("http://127.0.0.1:8766/api/v1/sesiuni/s1/documente/a.md/sterge");
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({ de: "owner", confirm_plan: true });
  });
});
