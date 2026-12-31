import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { Chat } from "../views/Chat";
import { AnunturiAgent, TerminaleAgent } from "../views/TerminaleAgent";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({})), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

async function ctxDe(api: MockApi): Promise<ViewProps> {
  const snap = await api.getSnapshot();
  snap.agents[0].slashCommands = [{ name: "compact", description: "Compactează contextul" }, { name: "review", description: "Revizuiește", inputHint: "ce" }];
  return {
    snap, api, sid: snap.session.id, act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(),
    openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(),
    ctxMenu: vi.fn(), dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(), inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
  } as unknown as ViewProps;
}

describe("atașamente în chat", () => {
  it("un fișier text ales apare ca chip și pleacă odată cu mesajul", async () => {
    const api = new MockApi();
    const post = vi.spyOn(api, "postMessage");
    const ctx = await ctxDe(api);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const f = new File(["# notă\n"], "nota.md", { type: "text/markdown" });
    const input = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [f] } });
    await waitFor(() => expect(screen.getByText("nota.md")).toBeTruthy());
    fireEvent.click(screen.getByLabelText("Trimite mesajul")); // fără text, doar atașament
    await waitFor(() => expect(post).toHaveBeenCalled());
    const at = post.mock.calls[0][8] as { name: string; mime: string; data: string }[];
    expect(at.map((a) => a.name)).toEqual(["nota.md"]);
    expect(new TextDecoder().decode(Uint8Array.from(atob(at[0].data), (c) => c.charCodeAt(0)))).toBe("# notă\n");
  });

  it("refuză ce nu e imagine sau text", async () => {
    const api = new MockApi();
    const ctx = await ctxDe(api);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const input = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["MZ"], "x.exe")] } });
    await waitFor(() => expect(ctx.toast).toHaveBeenCalledWith(expect.stringContaining("se atașează imagini")));
  });

  it("lipirea (paste) dintr-un clipboard doar cu items (fără files) atașează imaginea", async () => {
    const api = new MockApi();
    const ctx = await ctxDe(api);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const ta = screen.getByPlaceholderText(/Scrie ca/);
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "", { type: "image/png" });
    fireEvent.paste(ta, {
      clipboardData: {
        files: [],
        items: [{ kind: "file", type: "image/png", getAsFile: () => png }],
      },
    });
    await waitFor(() => expect(screen.getByLabelText("Atașamente")).toBeTruthy());
    expect(screen.getByText(/captura-.*\.png/)).toBeTruthy();
  });

  it("drag & drop cu o imagine fără MIME (doar extensie .png) o atașează în loc să deschidă dialog de document", async () => {
    const api = new MockApi();
    const ctx = await ctxDe(api);
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const chat = container.querySelector("section.chat") as HTMLElement;
    const png = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], "schema.png", { type: "" });
    fireEvent.dragEnter(chat, { dataTransfer: { types: ["Files"], files: [png] } });
    fireEvent.dragOver(chat, { dataTransfer: { types: ["Files"], files: [png] } });
    expect(chat.classList.contains("drop")).toBe(true);
    fireEvent.drop(chat, { dataTransfer: { types: ["Files"], files: [png] } });
    await waitFor(() => expect(screen.getByText("schema.png")).toBeTruthy());
    expect(ctx.openDialog).not.toHaveBeenCalled();
  });
});

describe("comenzi slash în chat", () => {
  it("sugerează comenzile agentului ales și le trimite direct lui", async () => {
    const api = new MockApi();
    const slash = vi.spyOn(api, "slashAgent").mockResolvedValue(undefined);
    const ctx = await ctxDe(api);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.click(screen.getByLabelText("Destinatar"));
    fireEvent.click(await screen.findByTestId(`dest-opt-${ctx.snap.agents[0].handle}`));
    const ta = screen.getByPlaceholderText(/Scrie ca/) as HTMLTextAreaElement;
    fireEvent.change(ta, { target: { value: "/co" } });
    expect(screen.getByText("/compact")).toBeTruthy();
    expect(screen.queryByText("/review")).toBeNull();
    fireEvent.keyDown(ta, { key: "Tab" });
    expect(ta.value).toBe("/compact ");
    fireEvent.click(screen.getByLabelText("Trimite mesajul"));
    await waitFor(() => expect(slash).toHaveBeenCalledWith(ctx.sid, ctx.snap.agents[0].handle, "compact", ""));
  });

  it("fără agent ales spune ce să facă", async () => {
    const api = new MockApi();
    const ctx = await ctxDe(api);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.change(screen.getByPlaceholderText(/Scrie ca/), { target: { value: "/" } });
    expect(screen.getByText(/Alege un agent ca destinatar/)).toBeTruthy();
  });
});

describe("terminalele și anunțurile agentului", () => {
  it("listează terminalul care rulează cu ieșirea lui și îl reîmprospătează", async () => {
    const api = new MockApi();
    const ctx = await ctxDe(api);
    const lista = await api.agentTerminals("s", "h");
    render(<TerminaleAgent ctx={ctx} handle="h" initial={lista} />);
    expect(screen.getByText("npm test")).toBeTruthy();
    expect(screen.getByText(/✓ chat.test.tsx/)).toBeTruthy();
    expect(screen.getByText(/rulează/)).toBeTruthy();
    expect(screen.getByText("git status")).toBeTruthy();
  });

  it("anunțurile au severitate, iar compactarea e spusă pe românește", () => {
    render(<AnunturiAgent events={[
      { id: 1, type: "notificare", text: "[warning] Cota aproape epuizată — mai ai 5%", at: "2026-12-22T10:00:00" },
      { id: 2, type: "compactare", text: "c1 completed", at: "2026-12-22T10:01:00" },
      { id: 3, type: "plan", text: "x", at: "2026-12-22T10:02:00" },
    ]} />);
    expect(screen.getByText(/Cota aproape epuizată — mai ai 5%/)).toBeTruthy();
    expect(screen.getByText("warning").className).toContain("warn");
    expect(screen.getByText("Contextul a fost compactat.")).toBeTruthy();
    expect(screen.queryByText("x")).toBeNull();
  });
});
