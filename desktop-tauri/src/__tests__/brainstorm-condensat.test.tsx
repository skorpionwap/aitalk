import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Snapshot } from "../api/types";
import { BrainstormView } from "../views/Brainstorm";
import { SetariView } from "../views/Rest";
import { AgentsView } from "../views/Agents";

/* L2 (#96): Brainstorming cu un singur rând fix și reparațiile mici din Rest.tsx. */

async function makeCtx(mutare?: (snap: Snapshot) => void): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  mutare?.(snap);
  return {
    snap, api, sid: snap.session.id,
    act: async (fn, _success) => { await fn(); },
    toast: vi.fn(),
    openDoc: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(),
    openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
    dismissed: new Set(), setDismissed: vi.fn(),
    unreadDocs: new Set(), markDocSeen: vi.fn(),
    docName: null, setDocName: vi.fn(),
    wideRead: false, setWideRead: vi.fn(),
    inspector: null, setInspector: vi.fn(),
    refresh: vi.fn(),
  };
}

const confirmNativ = vi.fn();
const deschise = (container: HTMLElement) =>
  [...container.querySelectorAll<HTMLElement>(".bs-row-head")].map((b) => b.getAttribute("aria-expanded"));

afterEach(() => {
  confirmNativ.mockClear();
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("Brainstorming: un singur rând fix (#96)", () => {
  it("rândul fix are titlul, faza n/8, depunerile și butonul de avansare; problema nu e în el", async () => {
    const ctx = await makeCtx((s) => {
      s.brainstorm!.depuneri = { depus: ["muse", "claude-acp"], lipsesc: ["gemini-consilier"], depuse: 2, asteptate: 3 };
    });
    const { container } = render(<BrainstormView ctx={ctx} />);
    const bar = container.querySelector<HTMLElement>(".bs-bar")!;
    expect(bar).toBeTruthy();
    expect(within(bar).getByText("Interfață densă de desktop vs. simplitate")).toBeTruthy();
    expect(within(bar).getByText("2/3 au depus")).toBeTruthy();
    expect(within(bar).getByRole("button", { name: "Arată sau ascunde problema" })).toBeTruthy();
    expect(within(bar).getByRole("button", { name: /Avansează la polenizare/ })).toBeTruthy();
    expect(bar.querySelector("#bs-problema")).toBeNull();
    // indicatorul de fază din bară era ascuns din CSS: informația stă doar în stepper
    expect(bar.querySelector(".bs-dots")).toBeNull();
    expect(container.querySelectorAll(".stepper .step-p").length).toBe(8);
    expect(container.querySelectorAll(".stepper .step-p.done").length).toBe(3);
    expect(container.querySelectorAll(".stepper .step-p.cur").length).toBe(1);
  });

  it("fără depuneri raportate, rândul fix arată doar faza și butonul de avansare", async () => {
    const ctx = await makeCtx();
    const { container } = render(<BrainstormView ctx={ctx} />);
    const bar = container.querySelector<HTMLElement>(".bs-bar")!;
    expect(within(bar).queryByText(/au depus/)).toBeNull();
    expect(within(bar).getByText(/Avansează la polenizare/)).toBeTruthy();
  });

  it("problema stă în zona derulabilă, deschisă, și se pliază cu alegere ținută minte", async () => {
    vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => { cb(0); return 0; });
    const ctx = await makeCtx();
    const cheie = `canal.bs.problema.${ctx.sid}`;
    localStorage.removeItem(cheie);
    const prima = render(<BrainstormView ctx={ctx} />);
    const problema = prima.container.querySelector<HTMLDetailsElement>("#bs-problema")!;
    expect(problema.open).toBe(true);
    expect(problema.closest(".bs-bar")).toBeNull();
    expect(within(problema).getByText(/Cât de densă poate fi/)).toBeTruthy();
    expect(within(problema).getByText(/Constrângeri: Identitate web obligatorie/)).toBeTruthy();
    expect(within(problema).getByText(/Criterii: Permisiunile vizibile mereu/)).toBeTruthy();
    expect(within(problema).getByText(/Traseu:/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Arată sau ascunde problema" }));
    expect(problema.open).toBe(false);
    expect(localStorage.getItem(cheie)).toBe("0");

    // deschiderea din rândul fix aduce problema înapoi
    fireEvent.click(screen.getByRole("button", { name: "Arată sau ascunde problema" }));
    expect(problema.open).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Arată sau ascunde problema" }));
    expect(problema.open).toBe(false);
    prima.unmount();

    // la redeschiderea vederii alegerea rămâne: pliată
    const doua = render(<BrainstormView ctx={ctx} />);
    expect(doua.container.querySelector<HTMLDetailsElement>("#bs-problema")!.open).toBe(false);
  });

  it("runda oarbă ocupă un singur rând, pliat, cu autorii numărați", async () => {
    const ctx = await makeCtx();
    render(<BrainstormView ctx={ctx} />);
    // getByText aruncă dacă găsește mai multe: deci «Rundă oarbă» apare o singură dată
    const rând = screen.getByText(/Rundă oarbă/);
    expect(rând.textContent).toMatch(/1 propunere sigilată/);
    const panou = rând.closest("details")!;
    expect(panou.open).toBe(false);
    expect(panou.textContent).toMatch(/opencode-verifier ×1/);
  });

  it("contraargumentele și steelman-urile stau sub ținta lor", async () => {
    const ctx = await makeCtx();
    const { container } = render(<BrainstormView ctx={ctx} />);
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(5);
    expect(container.querySelector('.bs-row[data-id="1"] > .bs-row.copil[data-id="5"]')).toBeTruthy();
    expect(container.querySelector('.bs-row[data-id="2"] > .bs-row.copil[data-id="6"]')).toBeTruthy();
    // rândul pliat spune câte răspunsuri are ținta
    expect(within(container.querySelector('.bs-row[data-id="1"]')!).getByText("1 răspuns")).toBeTruthy();
  });

  it("filtru pe autor și pe tip; rândul rămâne vizibil și când doar un răspuns de-al lui trece filtrul", async () => {
    const ctx = await makeCtx();
    const { container } = render(<BrainstormView ctx={ctx} />);
    // muse a răspuns (steelman #6) la propunerea lui gemini-consilier: ținta rămâne, ca răspunsul să se vadă
    fireEvent.change(screen.getByLabelText("Filtru pe autor"), { target: { value: "muse" } });
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(2);
    expect(container.querySelector('.bs-row[data-id="1"]')).toBeTruthy();
    expect(container.querySelector('.bs-row[data-id="2"] > .bs-row.copil[data-id="6"]')).toBeTruthy();
    expect(screen.getByText(/2 din 5 afișate/)).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Filtru pe autor"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Filtru pe tip"), { target: { value: "contraargument" } });
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(1);
    expect(container.querySelector('.bs-row[data-id="1"] > .bs-row.copil[data-id="5"]')).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Filtru pe tip"), { target: { value: "hibrid" } });
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(1);
    expect(container.querySelector('.bs-row[data-id="7"]')).toBeTruthy();
  });

  it("extinde tot și strânge tot", async () => {
    const ctx = await makeCtx();
    const { container } = render(<BrainstormView ctx={ctx} />);
    expect(deschise(container).every((s) => s === "false")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Extinde tot/ }));
    expect(deschise(container).every((s) => s === "true")).toBe(true);
    // textul întreg și acțiunea de atac apar doar la rândurile deschise: trei propuneri
    expect(screen.getAllByRole("button", { name: /Atacă constructiv/ }).length).toBe(3);
    fireEvent.click(screen.getByRole("button", { name: /Strânge tot/ }));
    expect(deschise(container).every((s) => s === "false")).toBe(true);
  });

  it("un răspuns la un răspuns stă sub el, la orice adâncime, și îl găsește și filtrul pe autor", async () => {
    const ctx = await makeCtx((s) => {
      s.brainstorm!.items.push({
        id: 9, author: "claude-acp", type: "contraargument", target: 5, sealed: false,
        at: new Date().toISOString(), text: "Răspuns la contraargumentul #5.",
      });
    });
    const { container } = render(<BrainstormView ctx={ctx} />);
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(5);
    const cuib = '.bs-row[data-id="1"] > .bs-row.copil[data-id="5"] > .bs-row.copil[data-id="9"]';
    expect(container.querySelector(cuib)).toBeTruthy();

    // claude-acp a răspuns la un contraargument al altcuia: firul până la el rămâne vizibil
    fireEvent.change(screen.getByLabelText("Filtru pe autor"), { target: { value: "claude-acp" } });
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(3);
    expect(screen.getByText(/3 din 5 afișate/)).toBeTruthy();
    expect(container.querySelector(cuib)).toBeTruthy();
    expect(container.querySelector('.bs-row[data-id="2"]')).toBeNull();

    fireEvent.change(screen.getByLabelText("Filtru pe autor"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: /Extinde tot/ }));
    expect(deschise(container).length).toBe(8);
    expect(deschise(container).every((s) => s === "true")).toBe(true);
  });

  it("un cerc de ținte nu blochează lista", async () => {
    const ctx = await makeCtx((s) => {
      s.brainstorm!.items.push(
        { id: 10, author: "muse", type: "contraargument", target: 11, sealed: false, at: new Date().toISOString(), text: "Unu." },
        { id: 11, author: "muse", type: "contraargument", target: 10, sealed: false, at: new Date().toISOString(), text: "Doi." },
      );
    });
    const { container } = render(<BrainstormView ctx={ctx} />);
    // primul din cerc devine rând principal, al doilea stă sub el: fiecare apare o singură dată
    expect(container.querySelectorAll(".bs-row:not(.copil)").length).toBe(6);
    expect(container.querySelectorAll('.bs-row[data-id="10"]')).toHaveLength(1);
    expect(container.querySelector('.bs-row[data-id="10"] > .bs-row.copil[data-id="11"]')).toBeTruthy();
    expect(container.querySelectorAll('.bs-row[data-id="11"]')).toHaveLength(1);
  });

  it("decizia owner-ului e pliată până la sinteză", async () => {
    const ctx = await makeCtx();
    const { container } = render(<BrainstormView ctx={ctx} />);
    const decizie = container.querySelector<HTMLDetailsElement>("#bs-decizie")!;
    expect(decizie.open).toBe(false);
    expect(within(decizie).getByText(/pliată până la sinteză/)).toBeTruthy();

    const ctxSinteza = await makeCtx((s) => { s.brainstorm!.phase = "sinteza"; });
    const { container: c2 } = render(<BrainstormView ctx={ctxSinteza} />);
    await waitFor(() => expect(c2.querySelector<HTMLDetailsElement>("#bs-decizie")!.open).toBe(true));
    expect(within(c2.querySelector("#bs-decizie")!).queryByText(/pliată până la sinteză/)).toBeNull();
  });

  it("avansarea peste cineva care n-a depus cere a doua apăsare, fără confirm() nativ", async () => {
    vi.stubGlobal("confirm", confirmNativ);
    const ctx = await makeCtx((s) => {
      const b = s.brainstorm!;
      b.phase = "generare";
      b.pasUrmator = { actiune: "faza", faza: "cartografiere", eticheta: "Arată ideile tuturor" };
      b.depuneri = { depus: ["muse"], lipsesc: ["gemini-consilier"], depuse: 1, asteptate: 2 };
    });
    const avanseaza = vi.spyOn(ctx.api, "brainstormAdvance").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);

    fireEvent.click(screen.getByRole("button", { name: /Arată ideile tuturor/ }));
    expect(avanseaza).not.toHaveBeenCalled();
    const intrebarea = screen.getByRole("button", { name: /Nu au depus toți.*Avansezi oricum\?/ });
    expect(intrebarea.className).toContain("confirming");

    fireEvent.click(intrebarea);
    expect(avanseaza).toHaveBeenCalledWith(ctx.sid, 5, "cartografiere");
    expect(confirmNativ).not.toHaveBeenCalled();
  });

  it("când au depus toți, avansarea merge din prima apăsare", async () => {
    const ctx = await makeCtx((s) => {
      const b = s.brainstorm!;
      b.phase = "generare";
      b.pasUrmator = { actiune: "faza", faza: "cartografiere", eticheta: "Arată ideile tuturor" };
      b.depuneri = { depus: ["muse", "gemini-consilier"], lipsesc: [], depuse: 2, asteptate: 2 };
    });
    const avanseaza = vi.spyOn(ctx.api, "brainstormAdvance").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    fireEvent.click(screen.getByRole("button", { name: /Arată ideile tuturor/ }));
    expect(avanseaza).toHaveBeenCalledWith(ctx.sid, 5, "cartografiere");
  });

  it("pasul «decide» deschide panoul deciziei în loc să avansez", async () => {
    vi.stubGlobal("requestAnimationFrame", (cb: (t: number) => void) => { cb(0); return 0; });
    const ctx = await makeCtx((s) => {
      s.brainstorm!.pasUrmator = { actiune: "decide", faza: "decizie", eticheta: "Scrie decizia" };
    });
    const avanseaza = vi.spyOn(ctx.api, "brainstormAdvance").mockResolvedValue(undefined);
    const { container } = render(<BrainstormView ctx={ctx} />);
    expect(container.querySelector<HTMLDetailsElement>("#bs-decizie")!.open).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /Scrie decizia/ }));
    expect(avanseaza).not.toHaveBeenCalled();
    expect(container.querySelector<HTMLDetailsElement>("#bs-decizie")!.open).toBe(true);
  });

  it("formularul de adăugare se deschide din buton și trimite elementul", async () => {
    const ctx = await makeCtx();
    const adauga = vi.spyOn(ctx.api, "brainstormAddItem").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    expect(screen.queryByLabelText("Tipul elementului")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Adaugă/ }));
    // după dezvăluire nucleul nu mai primește propuneri, deci «propunere» nu se mai oferă
    expect(screen.getByLabelText("Tipul elementului").querySelectorAll("option").length).toBe(8);
    fireEvent.change(screen.getByLabelText("Tipul elementului"), { target: { value: "experiment" } });
    fireEvent.change(screen.getByPlaceholderText("Textul elementului…"), { target: { value: "Experiment nou" } });
    fireEvent.click(screen.getByRole("button", { name: "Adaugă" }));
    await waitFor(() => expect(adauga).toHaveBeenCalledWith(ctx.sid, 5, "experiment", "Experiment nou", undefined, undefined));
    await waitFor(() => expect(screen.queryByLabelText("Tipul elementului")).toBeNull());
  });

  it("în runda oarbă formularul oferă doar propunere, iar «automat» stă în meniul rândului fix", async () => {
    const ctx = await makeCtx((s) => { s.brainstorm!.phase = "generare"; });
    render(<BrainstormView ctx={ctx} />);
    const bar = within(screen.getByRole("region", { name: "Brainstorming" }));
    expect(bar.getByText(/dezvăluire automată/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Adaugă/ }));
    const select = screen.getByLabelText("Tipul elementului");
    expect(select.querySelectorAll("option").length).toBe(1);
    expect(select.textContent).toContain("propunere");
  });

  it("un brainstorming închis păstrează decizia și butonul de pornire a unuia nou", async () => {
    const ctx = await makeCtx((s) => {
      s.brainstorm!.phase = "inchis";
      s.brainstorm!.decision = "Mergem pe hibridul #7.";
    });
    const { container } = render(<BrainstormView ctx={ctx} />);
    expect(screen.getByText(/Decizie: Mergem pe hibridul #7\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Brainstorming nou/ })).toBeTruthy();
    expect(container.querySelector("#bs-decizie")).toBeNull();
  });

  it("la crearea unui brainstorming se pot alege tipul (complet/minimal), pragul și modul anonim", async () => {
    const ctx = await makeCtx((s) => { s.brainstorm = null; });
    const creeaza = vi.spyOn(ctx.api, "brainstormCreate").mockResolvedValue(undefined);
    render(<BrainstormView ctx={ctx} />);
    fireEvent.change(screen.getByPlaceholderText("Titlu"), { target: { value: "Decizie rapidă" } });
    fireEvent.click(screen.getByRole("radio", { name: /Minimal/ }));
    fireEvent.change(screen.getByLabelText("Pragul brainstormingului"), { target: { value: "mic" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Anonim temporar/ }));
    fireEvent.click(screen.getByRole("button", { name: /Pornește brainstormingul/ }));
    await waitFor(() => expect(creeaza).toHaveBeenCalledWith(
      ctx.sid, "Decizie rapidă", "", "", "", { level: "minimal", threshold: "mic", anonymous: true },
    ));
  });

  it("modalul de decizie & sinteză generează secțiuni, acceptă răspunsuri la întrebări și trimite agentului ales pentru plan", async () => {
    const ctx = await makeCtx((s) => { s.brainstorm!.phase = "decizie"; });
    const cere = vi.spyOn(ctx.api, "brainstormAsistentCere").mockResolvedValue(42);
    const rasp = vi.spyOn(ctx.api, "brainstormAsistentRaspuns").mockResolvedValue({
      stare: "gata",
      necunoscute: [],
      decizie: "Mergem pe varianta A.",
      motiv: "E mai simplă (#1).",
      alegeri: "1. Păstrăm compatibilitatea",
      intrebari: "Care e termenul țintă?",
      minoritate: "niciun dezacord",
    });
    const post = vi.spyOn(ctx.api, "postMessage").mockResolvedValue(undefined);
    const openDialog = vi.fn();
    ctx.openDialog = openDialog;
    render(<BrainstormView ctx={ctx} />);
    fireEvent.click(screen.getByRole("button", { name: /Ecran de decizie & sinteză/ }));
    expect(openDialog).toHaveBeenCalledTimes(1);
    const modalNode = openDialog.mock.calls[0][0] as React.ReactElement;
    render(modalNode);
    fireEvent.click(screen.getByRole("button", { name: /Generează sinteza/ }));
    await waitFor(() => expect(cere).toHaveBeenCalled(), { timeout: 4000 });
    await waitFor(() => expect(rasp).toHaveBeenCalled(), { timeout: 4000 });
    await waitFor(() => expect(screen.getByText(/Care e termenul țintă\?/)).toBeTruthy(), { timeout: 4000 });
    fireEvent.change(screen.getByPlaceholderText("Răspunsul tău…"), { target: { value: "Până vineri" } });
    fireEvent.change(screen.getByPlaceholderText(/Alte observații/), { target: { value: "Fără migrări" } });
    fireEvent.click(screen.getByRole("button", { name: "Trimite pentru plan" }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0][1]).toContain("Mergem pe varianta A.");
    expect(post.mock.calls[0][1]).toContain("Care e termenul țintă?");
    expect(post.mock.calls[0][1]).toContain("Până vineri");
    expect(post.mock.calls[0][1]).toContain("Fără migrări");
    expect(post.mock.calls[0][2]).toBe("propunere");
  });
});

describe("Rest.tsx: reparații mici (#99)", () => {
  it("«Eliberează tot» cere a doua apăsare, fără confirm() nativ", async () => {
    vi.stubGlobal("confirm", confirmNativ);
    const ctx = await makeCtx();
    const elibereaza = vi.spyOn(ctx.api, "releaseReservations").mockResolvedValue(undefined);
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: /Eliberează tot \(ale tuturor\)/ }));
    expect(elibereaza).not.toHaveBeenCalled();
    const intrebarea = screen.getByRole("button", { name: "Sigur? Eliberează toate (4)" });
    expect(intrebarea.className).toContain("confirming");

    fireEvent.click(intrebarea);
    expect(elibereaza).toHaveBeenCalledWith(ctx.sid, "owner");
    expect(confirmNativ).not.toHaveBeenCalled();
  });

  it("nota de la Context nu mai spune că valorile sunt demo și nu mai folosește jargon intern", async () => {
    const ctx = await makeCtx();
    const { container } = render(<AgentsView ctx={ctx} />);
    expect(container.textContent).not.toMatch(/valori demo/i);
    expect(container.textContent).not.toMatch(/usage_update/);
    expect(container.textContent).toMatch(/ocuparea curentă a ferestrei de context/);
    // nota nu mai are asterisc, deci nici antetul coloanei
    expect(screen.getByRole("columnheader", { name: "Cost" })).toBeTruthy();
    expect(screen.queryByText("Cost*")).toBeNull();
  });
});
