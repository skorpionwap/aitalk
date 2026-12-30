import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { Chat } from "../views/Chat";
import { DocsView } from "../views/Docs";
import { SetariView } from "../views/Rest";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { pornesteImagini, setContextImagini } from "../lib/imagini";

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
});

async function makeCtx(overrides?: Partial<ViewProps>, apiOverrides?: Record<string, unknown>): Promise<ViewProps> {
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
    docName: "analiza-acp-v1.md", setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
    ...overrides,
  };
}

describe("Reparații review 9a574c3 (UI + mock + imagini)", () => {
  it("MockApi: previewDelivery respectă doar + word-boundary și verifyMemoryAnchors validează mesaj:#n", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    const handles = snap.agents.filter((a) => a.status !== "mort").map((a) => a.handle);
    expect(handles.length).toBeGreaterThanOrEqual(2);
    const [a, b] = handles;

    const prev = await api.previewDelivery(snap.session.id, "toți", "salut", "info", "owner", undefined, [a]);
    expect(prev.find((x) => x.handle === a)?.acum).toBe(true);
    expect(prev.find((x) => x.handle === b)?.acum).toBe(false);

    // substring nu se potrivește ca mențiune (ex. @claude nu menționează @claude-acp)
    const prevSub = await api.previewDelivery(snap.session.id, "toți", "@claud", "info", "owner");
    const cl = prevSub.find((x) => x.handle === "claude-acp");
    if (cl) expect(cl.motiv).not.toBe("menționat");

    // ancoră mesaj:#999999 devine de_reverificat
    snap.memory.push({ id: 999, kind: "decizie", title: "X", text: "Y", author: "owner", at: "", ancora: "mesaj:#999999", stare: "activa" });
    const res = await api.verifyMemoryAnchors(snap.session.id);
    expect(res.de_reverificat).toContain(999);
  });

  it("Chat: eticheta secretar neambiguă, multi trimite doar în preview și se păstrează după trimitere", async () => {
    const previewDelivery = vi.fn().mockResolvedValue([
      { handle: "claude-acp", acum: true, motiv: "secretar", secretar: true },
      { handle: "muse", acum: false, motiv: "doar chemat" },
    ]);
    const postMessage = vi.fn().mockResolvedValue(undefined);
    const ctx = await makeCtx({}, { previewDelivery, postMessage });
    ctx.snap = { ...ctx.snap, secretar: "claude-acp" };

    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const btn = screen.getByLabelText("Destinatar");
    await waitFor(() => expect(btn.textContent).toBe("toți (⭐ claude-acp)▾"));

    fireEvent.click(btn);
    fireEvent.click(await screen.findByTestId("dest-opt-claude-acp"));
    fireEvent.click(screen.getByTestId("dest-opt-muse"));
    await waitFor(() => {
      expect(previewDelivery.mock.calls.some((c) => Array.isArray(c[6]) && c[6].length === 2)).toBe(true);
    });

    const ta = screen.getByPlaceholderText(/Scrie ca owner/i);
    fireEvent.change(ta, { target: { value: "Follow-up subset" } });
    fireEvent.click(screen.getByRole("button", { name: /Trimite mesajul/i }));
    await waitFor(() => expect(postMessage).toHaveBeenCalledTimes(1));
    // selecția multiplă se păstrează după trimitere
    expect(btn.textContent).toContain("2 aleși");
  });

  it("Docs: butonul de ștergere se dezactivează pe durata cererii", async () => {
    let dialog: React.ReactNode = null;
    let resolveDel!: () => void;
    const deleteDoc = vi.fn(() => new Promise<void>((r) => { resolveDel = r; }));
    const ctx = await makeCtx({ openDialog: (el) => { dialog = el; } }, { deleteDoc });

    render(<DocsView ctx={ctx} />);
    fireEvent.click(await screen.findByRole("button", { name: /^Șterge$/i }));
    render(dialog);
    const confirmBtn = (await screen.findByRole("button", { name: /Șterge definitiv/i })) as HTMLButtonElement;
    fireEvent.click(confirmBtn);
    await waitFor(() => expect(confirmBtn.disabled).toBe(true));
    resolveDel();
    await waitFor(() => expect(deleteDoc).toHaveBeenCalledTimes(1));
  });

  it("Rest: butonul Dezarhivează apelează unarchiveMemory", async () => {
    const unarchiveMemory = vi.fn().mockResolvedValue({ dezarhivate: 1 });
    const ctx = await makeCtx({}, { unarchiveMemory });
    ctx.snap.memory.push({ id: 77, kind: "decizie", title: "Arhivată", text: "txt", author: "owner", at: "", stare: "arhivata" });
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("memorie-dezarhiveaza-77"));
    await waitFor(() => expect(unarchiveMemory).toHaveBeenCalledWith(ctx.sid, [77]));
  });

  it("imagini: observatorul hidratează nodurile adăugate fără să rescanneze tot documentul", async () => {
    const api = new MockApi();
    setContextImagini(api, "s1");
    const spy = vi.spyOn(api, "imagineProiect");
    const oprire = pornesteImagini();
    const div = document.createElement("div");
    div.innerHTML = `<img class="md-img" alt="x" data-img-cale="img/nou.png">`;
    document.body.appendChild(div);
    await waitFor(() => expect(spy).toHaveBeenCalledWith("s1", "img/nou.png"));
    oprire();
    div.remove();
  });
});
