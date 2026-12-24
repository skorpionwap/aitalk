import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import * as mdLib from "../lib/md";
import { Chat, AtasDialog, injectDoclinks } from "../views/Chat";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({})), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("../lib/md", async (orig) => {
  const m = await orig<typeof import("../lib/md")>();
  return { ...m, md: vi.fn(m.md) };
});

async function makeCtx(over: Partial<ViewProps> = {}): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id,
    act: async (fn) => { await fn(); }, toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(),
    replyTo: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(), ...over,
  } as ViewProps;
}

describe("#4 tastarea în compozitor nu re-randează mesajele", () => {
  it("md() nu se mai apelează la fiecare caracter", async () => {
    const ctx = await makeCtx();
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const ta = document.getElementById("ptext") as HTMLTextAreaElement;
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const mdMock = vi.mocked(mdLib.md);
    const inainte = mdMock.mock.calls.length;
    expect(inainte).toBeGreaterThan(0);
    for (const t of ["a", "ab", "abc", "abcd"]) fireEvent.change(ta, { target: { value: t } });
    expect(ta.value).toBe("abcd");
    expect(mdMock.mock.calls.length).toBe(inainte);
  });
});

describe("#23 injectDoclinks nu atinge atributele HTML", () => {
  it("numele din href=\"…\" rămâne, textul se leagă; fără dublare în <a>/<button>", () => {
    const html = '<a href="plan.md">plan.md</a> vezi plan.md și <code>plan.md</code>';
    const out = injectDoclinks(html, ["plan.md"]);
    expect(out).toContain('<a href="plan.md">plan.md</a>');
    expect(out).toContain('vezi <button class="doclink" data-doc="plan.md">');
    expect((out.match(/class="doclink"/g) || []).length).toBe(2);
  });
});

describe("#8 atașament cu base64 invalid", () => {
  it("nu aruncă: arată o eroare", async () => {
    const ctx = await makeCtx();
    vi.spyOn(ctx.api, "atasament").mockResolvedValue({ name: "x.txt", mime: "text/plain", data: "@@@nu-e-base64@@@", kind: "text" } as never);
    render(<AtasDialog ctx={ctx} id={1} />);
    await waitFor(() => expect(screen.getByText(/nu s-a putut decoda/i)).toBeTruthy());
  });
});

describe("#23 Enter în timpul compoziției IME nu trimite", () => {
  it("isComposing → fără postMessage; Enter normal trimite", async () => {
    const ctx = await makeCtx();
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue(undefined as never);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const ta = document.getElementById("ptext") as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "salut" } });
    fireEvent.keyDown(ta, { key: "Enter", isComposing: true });
    expect(post).not.toHaveBeenCalled();
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(post).toHaveBeenCalled());
  });
});

describe("#23 peste MAX_ATAS: toast", () => {
  it("fișierele peste limită nu sunt ignorate în tăcere", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const inp = container.querySelectorAll('input[type="file"]')[0] as HTMLInputElement;
    const f = (i: number) => new File(["x"], `f${i}.txt`, { type: "text/plain" });
    await act(async () => { fireEvent.change(inp, { target: { files: [f(1), f(2), f(3), f(4), f(5), f(6)] } }); await new Promise((r) => setTimeout(r, 50)); });
    expect(ctx.toast).toHaveBeenCalledWith(expect.stringMatching(/Cel mult 4 atașamente/));
  });
});

describe("#15 copierea în clipboard fără eroare neprinsă", () => {
  it("clipboard respins → toast, nu excepție", async () => {
    const ctx = await makeCtx();
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: vi.fn(async () => { throw new Error("blocat"); }) } });
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const art = document.querySelector("article.msg") as HTMLElement;
    fireEvent.contextMenu(art);
    const items = vi.mocked(ctx.ctxMenu).mock.calls[0][2] as { label: string; fn?: () => void }[];
    const copy = items.find((i) => typeof i === "object" && i.label === "Copiază textul")!;
    copy.fn!();
    await waitFor(() => expect(ctx.toast).toHaveBeenCalledWith("Nu pot copia automat."));
  });
});
