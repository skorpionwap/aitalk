import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { Chat } from "../views/Chat";
import { construiesteCitat, construiesteMesaj, MAX_CITAT } from "../components/ComentariuSelectie";

async function makeCtx(mutare?: (s: Snapshot) => void): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  mutare?.(snap);
  return {
    snap, api, sid: snap.session.id,
    act: async (fn) => { await fn(); },
    toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
  };
}

afterEach(() => { window.getSelection()?.removeAllRanges(); localStorage.clear(); vi.restoreAllMocks(); });

/** Selectează tot conținutul unui nod și simulează sfârșitul selectării. */
async function selecteaza(start: Node, end: Node = start, whole = true) {
  const r = document.createRange();
  if (whole && start === end) r.selectNodeContents(start);
  else { r.setStart(start, 0); r.setEnd(end, end.nodeType === 3 ? (end.textContent || "").length : end.childNodes.length); }
  const s = window.getSelection()!; s.removeAllRanges(); s.addRange(r);
  await act(async () => { fireEvent.mouseUp(document.body); await new Promise((x) => setTimeout(x, 5)); });
}

const corp = (c: HTMLElement, n: number) => c.querySelector<HTMLElement>(`#m${n} .m-b`)!;

describe("Comentariu pe selecție în chat", () => {
  it("bara apare doar pe selecție în corpul unui mesaj, nu în antet", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(screen.queryByRole("toolbar", { name: /selectat/ })).toBeNull();
    await selecteaza(container.querySelector<HTMLElement>("#m120 .m-h b")!);
    expect(screen.queryByRole("toolbar", { name: /selectat/ })).toBeNull();
    await selecteaza(corp(container, 120));
    expect(screen.getByRole("toolbar", { name: /selectat/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Comentează/ })).toBeTruthy();
  });

  it("selecția peste mai multe mesaje nu are bară; Esc închide bara", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await selecteaza(corp(container, 119).firstChild!, corp(container, 120).firstChild!, false);
    expect(screen.queryByRole("toolbar", { name: /selectat/ })).toBeNull();
    await selecteaza(corp(container, 120));
    expect(screen.getByRole("toolbar", { name: /selectat/ })).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("toolbar", { name: /selectat/ })).toBeNull());
  });

  it("mesajele de prezență nu au bară", async () => {
    const ctx = await makeCtx((s) => {
      s.messages.push({ n: 900, from: "gemma", to: "toți", type: "info", at: s.messages[0].at, acks: [],
        text: "Salut! Sunt gemma și am intrat în sesiune." });
    });
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const el = container.querySelector<HTMLElement>("#m900 .m-b");
    if (el) { await selecteaza(el); expect(screen.queryByRole("toolbar", { name: /selectat/ })).toBeNull(); }
  });

  it("Trimite cheamă postMessage cu to/replyTo/text; Esc închide câmpul fără trimitere", async () => {
    const ctx = await makeCtx();
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const m = ctx.snap.messages.find((x) => x.n === 120)!;
    await selecteaza(corp(container, 120));
    fireEvent.click(screen.getByRole("button", { name: /Comentează/ }));
    const ta = await screen.findByLabelText("Comentariul tău");
    expect(document.activeElement).toBe(ta);
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Comentariul tău")).toBeNull());
    expect(post).not.toHaveBeenCalled();

    await selecteaza(corp(container, 120));
    fireEvent.click(screen.getByRole("button", { name: /Comentează/ }));
    const ta2 = await screen.findByLabelText("Comentariul tău");
    fireEvent.change(ta2, { target: { value: "De ce așa?" } });
    fireEvent.keyDown(ta2, { key: "Enter", ctrlKey: true });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [sid, text, type, to, replyTo, from, key] = post.mock.calls[0];
    expect(sid).toBe(ctx.sid);
    expect(to).toBe(m.from);
    expect(replyTo).toBe(120);
    expect(from).toBe("owner");
    expect(type).toBe("info");
    expect(key).toBeTruthy();
    expect(text.startsWith(`@${m.from}, despre #120:\n\n> `)).toBe(true);
    expect(text.endsWith("\n\nDe ce așa?")).toBe(true);
    expect(ctx.toast).toHaveBeenCalledWith(expect.stringContaining("trimis"));
  });

  it("autor owner → to = «toți», fără @owner", async () => {
    const ctx = await makeCtx();
    const own = ctx.snap.messages.find((x) => x.from === "owner" && !/eliminat|Salut/.test(x.text))!;
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await selecteaza(corp(container, own.n));
    fireEvent.click(screen.getByRole("button", { name: /Comentează/ }));
    fireEvent.change(await screen.findByLabelText("Comentariul tău"), { target: { value: "notă" } });
    fireEvent.click(screen.getByRole("button", { name: "Trimite" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][3]).toBe("toți");
    expect(post.mock.calls[0][4]).toBe(own.n);
    expect(post.mock.calls[0][1]).not.toContain("@owner");
  });

  it("eroarea de rețea dă toast și păstrează câmpul", async () => {
    const ctx = await makeCtx();
    vi.spyOn(ctx.api, "postMessage").mockRejectedValue(new Error("căzut"));
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await selecteaza(corp(container, 120));
    fireEvent.click(screen.getByRole("button", { name: /Comentează/ }));
    fireEvent.change(await screen.findByLabelText("Comentariul tău"), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: "Trimite" }));
    await waitFor(() => expect(ctx.toast).toHaveBeenCalledWith("Eroare: căzut"));
    expect(screen.getByLabelText("Comentariul tău")).toBeTruthy();
  });
});

describe("selecție în bloc de cod", () => {
  it("citatul păstrează codul într-un bloc ``` (fără 📋 din buton)", async () => {
    const ctx = await makeCtx((s) => {
      s.messages.push({ n: 901, from: "gemma", to: "toți", type: "info", at: s.messages[0].at, acks: [],
        text: "Uite:\n```js\nconst a = 1;\nconst b = 2;\n```\ngata" });
    });
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    await selecteaza(container.querySelector<HTMLElement>("#m901 pre")!);
    fireEvent.click(screen.getByRole("button", { name: /Comentează/ }));
    fireEvent.change(await screen.findByLabelText("Comentariul tău"), { target: { value: "ok?" } });
    fireEvent.click(screen.getByRole("button", { name: "Trimite" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0][1]).toBe("@gemma, despre #901:\n\n```\nconst a = 1;\nconst b = 2;\n```\n\nok?");
  });
});

describe("construiesteCitat", () => {
  it("scoate liniile goale și prefixează fiecare linie", () => {
    expect(construiesteCitat("a\n\n  b  \n\n", false)).toBe("> a\n> b");
  });
  it("trunchiază fragmentul lung la ~400 de caractere cu «…»", () => {
    const q = construiesteCitat("x".repeat(1000), false);
    expect(q).toBe("> " + "x".repeat(MAX_CITAT) + "…");
  });
  it("scapă markdown periculos: backticks, #, >, liste, @mențiuni", () => {
    const q = construiesteCitat("# titlu\n> alt citat\n- punct\n1. unu\nuse `x` și @gemma\n```", false);
    const l = q.split("\n");
    expect(l[0]).toBe("> \\# titlu");
    expect(l[1]).toBe("> \\> alt citat");
    expect(l[2]).toBe("> \\- punct");
    expect(l[3]).toBe("> \\1. unu");
    expect(l[4]).toBe("> use \\`x\\` și @\u200bgemma");
    expect(l[5]).toBe("> \\`\\`\\`");
    expect(q).not.toMatch(/(^|[^\\])`/);
  });
  it("cod → bloc ``` cu gard mai lung dacă codul conține ```", () => {
    expect(construiesteCitat("\nlet a = 1;\n\nlet b = 2;\n", true)).toBe("```\nlet a = 1;\n\nlet b = 2;\n```");
    expect(construiesteCitat("```js\nx\n```", true)).toBe("````\n```js\nx\n```\n````");
  });
  it("mesajul complet", () => {
    expect(construiesteMesaj("gemma", false, 5, "bun", false, " ok ")).toBe("@gemma, despre #5:\n\n> bun\n\nok");
    expect(construiesteMesaj("owner", true, 5, "bun", false, "ok")).toBe("Despre #5:\n\n> bun\n\nok");
  });
});

describe("Rezumă sesiunea (antet chat)", () => {
  const cuOllama = (s: Snapshot) => {
    s.agents.push({ ...s.agents[0], handle: "gemma", preset: "ollama", status: "liber" });
  };
  it("fără agent ollama: nu există intrare în meniu", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.contextMenu(container.querySelector(".chat-h .ct")!);
    expect(ctx.ctxMenu).not.toHaveBeenCalled();
  });
  it("cu agent ollama: intrarea apelează summarizeSession(sid, handle, 200)", async () => {
    const ctx = await makeCtx(cuOllama);
    const sum = vi.spyOn(ctx.api, "summarizeSession").mockResolvedValue({ n: 42 });
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.contextMenu(container.querySelector(".chat-h .ct")!);
    const items = (ctx.ctxMenu as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][2] as { label: string; fn: () => void }[];
    expect(items[0].label).toBe("Rezumă ultimele 200 de mesaje cu gemma");
    items[0].fn();
    await waitFor(() => expect(sum).toHaveBeenCalledWith(ctx.sid, "gemma", 200));
    await waitFor(() => expect(ctx.toast).toHaveBeenCalledWith(expect.stringContaining("#42")));
  });
});

describe("rezumatul: cererea blocantă nu e tăiată la 15 s", () => {
  it("summarizeSession folosește un timeout mai lung decât cererile obișnuite", async () => {
    const { REZUMAT_TIMEOUT_MS, CERERE_TIMEOUT_MS } = await import("../api/http");
    expect(REZUMAT_TIMEOUT_MS).toBeGreaterThan(240000); // serverul așteaptă până la 240 s
    expect(REZUMAT_TIMEOUT_MS).toBeGreaterThan(CERERE_TIMEOUT_MS);
  });
});
