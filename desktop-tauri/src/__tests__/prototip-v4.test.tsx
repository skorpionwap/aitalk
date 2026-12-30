import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import React from "react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { Sertar } from "../components/Sertar";
import { coadaDecizii } from "../lib/coada";
import { AcumView } from "../views/Acum";
import { SarcinaSertar } from "../views/Board";
import { BrainstormView } from "../views/Brainstorm";
import { Chat } from "../views/Chat";

/* Lucrurile noi aduse de prototipul v4: rândul de decizii cu taste, predarea unei sarcini,
 * ideile (ciorne, hibrid, sinteză, decizie fără contraargument) și adăugirile din chat. */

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
  document.body.className = "";
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function makeCtx(mutare?: (snap: Snapshot) => void, extra: Partial<ViewProps> = {}): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  mutare?.(snap);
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
    ...extra,
  };
}

/** AcumView cu «amânate» ținute în stare, ca în aplicație. */
function AcumViu({ ctx }: { ctx: ViewProps }) {
  const [dismissed, setDismissed] = React.useState<Set<string>>(new Set());
  return <AcumView ctx={{ ...ctx, dismissed, setDismissed }} />;
}

const pozitie = (c: HTMLElement) => c.querySelector(".coada-poz")?.textContent;

describe("Acum: un singur rând de decizii", () => {
  it("tasta → trece la următoarea, L o amână, iar «Anulează» din notificare o aduce înapoi", async () => {
    let anuleaza: (() => void) | undefined;
    const ctx = await makeCtx(undefined, {
      toast: vi.fn((_m: string, _e?: string, fn?: () => void) => { anuleaza = fn; }),
    });
    const n = coadaDecizii(ctx.snap, new Set()).coada.length;
    expect(n).toBeGreaterThan(1);
    const { container } = render(<AcumViu ctx={ctx} />);
    expect(pozitie(container)).toBe(`1 din ${n}`);

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(pozitie(container)).toBe(`2 din ${n}`);

    fireEvent.keyDown(window, { key: "l" });
    expect(pozitie(container)).toBe(`2 din ${n - 1}`);
    expect(screen.getByRole("button", { name: /elementele curățate \(1\)/ })).toBeTruthy();

    act(() => anuleaza!());
    expect(container.querySelector(".coada-poz")!.textContent).toContain(`din ${n}`);
  });

  it("A permite cererea afișată; o tastă ținută apăsată sau scrisă într-un câmp nu decide nimic", async () => {
    const ctx = await makeCtx();
    expect(coadaDecizii(ctx.snap, new Set()).coada[0].fel).toBe("permisiune");
    const decide = vi.spyOn(ctx.api, "decidePermission").mockResolvedValue(undefined);
    render(<><input aria-label="camp" /><AcumViu ctx={ctx} /></>);

    fireEvent.keyDown(screen.getByLabelText("camp"), { key: "a" });
    fireEvent.keyDown(window, { key: "a", repeat: true });
    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(decide).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "a" });
    expect(decide).toHaveBeenCalledWith(ctx.sid, ctx.snap.permissions[0].id, "allow_once");
  });

  it("cu chatul pe tot ecranul sau cu un sertar deschis, tastele nu decid pe la spate", async () => {
    const ctx = await makeCtx();
    const decide = vi.spyOn(ctx.api, "decidePermission").mockResolvedValue(undefined);
    render(<AcumViu ctx={ctx} />);

    document.body.classList.add("work-hidden");
    fireEvent.keyDown(window, { key: "a" });
    document.body.classList.remove("work-hidden");

    const sertar = render(<Sertar eticheta="Probă" titlu="Probă" onClose={vi.fn()}>x</Sertar>);
    fireEvent.keyDown(window, { key: "r" });
    sertar.unmount();
    expect(decide).not.toHaveBeenCalled();
  });
});

describe("Sertarul și predarea unei sarcini", () => {
  it("sertarul se închide cu Esc, cu ✕ și cu clic pe fundal", () => {
    const onClose = vi.fn();
    const { container } = render(<Sertar eticheta="Probă" titlu="Probă" onClose={onClose}>x</Sertar>);
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Închide" }));
    fireEvent.click(container.querySelector(".sertar-fundal")!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("«Predă» trimite sarcina celui ales, cu nota, fără să trezească pe nimeni dacă nu bifezi", async () => {
    let dialog: React.ReactNode = null;
    const ctx = await makeCtx(undefined, { openDialog: vi.fn((el: React.ReactNode) => { dialog = el; }) });
    const sarcina = ctx.snap.tasks.find((t) => t.state !== "facut")!;
    const preda = vi.spyOn(ctx.api, "handoverTask").mockResolvedValue(undefined);
    const nudge = vi.spyOn(ctx.api, "nudge").mockResolvedValue(undefined);
    render(<SarcinaSertar ctx={ctx} id={sarcina.id} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Predă/ }));
    render(<>{dialog}</>);

    const catre = screen.getByLabelText("Către") as HTMLSelectElement;
    const tinta = catre.options[catre.options.length - 1].value;
    expect([...catre.options].map((o) => o.value)).not.toContain(sarcina.lane);
    fireEvent.change(catre, { target: { value: tinta } });
    fireEvent.change(screen.getByLabelText("Notă (opțional)"), { target: { value: "  continuă de la teste  " } });
    fireEvent.click(screen.getByRole("button", { name: "Predă sarcina" }));

    await waitFor(() => expect(preda).toHaveBeenCalledWith(ctx.sid, sarcina.id, tinta, "continuă de la teste"));
    expect(nudge).not.toHaveBeenCalled();
  });
});

describe("Idei: ce se poate face acum din interfață", () => {
  const laAtac = (s: Snapshot) => { s.brainstorm!.phase = "atac"; };
  const deschideFormularul = () => fireEvent.click(screen.getByRole("button", { name: "Adaugă" }));
  const alegeTipul = (v: string) => fireEvent.change(screen.getByLabelText("Tipul elementului"), { target: { value: v } });
  const scrie = (text: string) => fireEvent.change(screen.getByPlaceholderText("Textul elementului…"), { target: { value: text } });
  const trimite = () => fireEvent.click(screen.getAllByRole("button", { name: "Adaugă" }).at(-1)!);

  it("un element început și netrimis rămâne după ce pleci de pe pagină", async () => {
    const ctx = await makeCtx(laAtac);
    const prima = render(<BrainstormView ctx={ctx} />);
    deschideFormularul();
    scrie("ciornă care nu trebuie pierdută");
    prima.unmount();
    render(<BrainstormView ctx={ctx} />);
    expect((screen.getByPlaceholderText("Textul elementului…") as HTMLTextAreaElement).value)
      .toBe("ciornă care nu trebuie pierdută");
  });

  it("un hibrid pleacă împreună cu părinții lui și cere cel puțin doi", async () => {
    const ctx = await makeCtx(laAtac);
    const add = vi.spyOn(ctx.api, "brainstormAddItem").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    deschideFormularul();
    alegeTipul("hibrid");
    scrie("unesc cele două");
    fireEvent.change(screen.getByLabelText("Părinții hibridului"), { target: { value: "#1" } });
    expect((screen.getAllByRole("button", { name: "Adaugă" }).at(-1) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Părinții hibridului"), { target: { value: "#1, #2" } });
    trimite();
    await waitFor(() => expect(add).toHaveBeenCalledWith(
      ctx.sid, ctx.snap.brainstorm!.id, "hibrid", "unesc cele două", undefined, undefined, [1, 2]));
  });

  it("sinteza spune care e ideea câștigătoare", async () => {
    const ctx = await makeCtx((s) => { s.brainstorm!.phase = "sinteza"; });
    const add = vi.spyOn(ctx.api, "brainstormAddItem").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    deschideFormularul();
    alegeTipul("sinteza");
    scrie("rezumatul");
    fireEvent.change(screen.getByLabelText("Ținta"), { target: { value: "#2" } });
    trimite();
    await waitFor(() => expect(add).toHaveBeenCalledWith(
      ctx.sid, ctx.snap.brainstorm!.id, "sinteza", "rezumatul", 2, undefined));
  });

  it("fără niciun contraargument, decizia se închide doar după ce o declari", async () => {
    const ctx = await makeCtx((s) => {
      s.brainstorm!.phase = "sinteza";
      s.brainstorm!.level = "complet";
      s.brainstorm!.items = s.brainstorm!.items.filter((i) => i.type !== "contraargument" && i.type !== "raport_minoritar");
    });
    const decide = vi.spyOn(ctx.api, "brainstormDecide").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    fireEvent.change(screen.getByPlaceholderText("Decizia + motivul…"), { target: { value: "mergem cu #1" } });
    const buton = screen.getByRole("button", { name: /Decide și închide/ }) as HTMLButtonElement;
    expect(buton.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("Declar că nimeni n-a găsit un contraargument"));
    fireEvent.click(buton);
    await waitFor(() => expect(decide).toHaveBeenCalledWith(ctx.sid, ctx.snap.brainstorm!.id, "mergem cu #1", "", true));
  });

  it("Shift+→ avansează faza, dar nu cât scrii într-un câmp", async () => {
    const ctx = await makeCtx(laAtac);
    const avans = vi.spyOn(ctx.api, "brainstormAdvance").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    fireEvent.keyDown(screen.getByPlaceholderText("Decizia + motivul…"), { key: "ArrowRight", shiftKey: true });
    expect(avans).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(avans).toHaveBeenCalledTimes(1));
  });
});

describe("Chat: adăugirile din prototip", () => {
  const camp = () => screen.getByPlaceholderText(/Scrie ca /) as HTMLTextAreaElement;

  it("citatul venit din altă parte se adaugă la ciornă, nu o înlocuiește", async () => {
    const ctx = await makeCtx();
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.change(camp(), { target: { value: "ce scrisesem" } });
    act(() => { window.dispatchEvent(new CustomEvent("canal-compose", { detail: { text: "Despre ideea #1 — " } })); });
    expect(camp().value).toBe("ce scrisesem\nDespre ideea #1 —");
  });

  it("o întrebare către tine are răspuns rapid, care dispare după ce ai răspuns", async () => {
    const ctx = await makeCtx((s) => {
      const n = Math.max(...s.messages.map((m) => m.n)) + 1;
      s.messages.push({ ...s.messages[s.messages.length - 1], n, from: "muse", to: "owner", type: "întrebare", text: "Continui?", replyTo: undefined });
    });
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue(undefined as never);
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const n = Math.max(...ctx.snap.messages.map((m) => m.n));
    const grup = await screen.findByRole("group", { name: `Răspuns rapid la #${n}` });
    fireEvent.click(within(grup).getByRole("button", { name: "Da" }));
    await waitFor(() => expect(post).toHaveBeenCalled());
    expect(post.mock.calls[0].slice(0, 5)).toEqual([ctx.sid, "@muse Da.", "info", "muse", n]);
    expect(screen.queryByRole("group", { name: `Răspuns rapid la #${n}` })).toBeNull();
  });

  it("un mesaj fixat rămâne sus și după reîncărcare, până îl scoți", async () => {
    const ctx = await makeCtx();
    const m = ctx.snap.messages[0];
    localStorage.setItem(`canal.cc.fixate.${ctx.sid}`, JSON.stringify([{ n: m.n, from: m.from, text: "de ținut minte" }]));
    render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const bara = screen.getByRole("group", { name: "Mesaje fixate" });
    expect(bara.textContent).toContain("de ținut minte");
    fireEvent.click(within(bara).getByRole("button", { name: `Scoate din fixate #${m.n}` }));
    expect(screen.queryByRole("group", { name: "Mesaje fixate" })).toBeNull();
  });
});
