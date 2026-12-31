import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { AcumView } from "../views/Acum";
import { AgentSertar, AgentsView } from "../views/Agents";

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id, dismissed: new Set<string>(), unreadDocs: new Set<string>(),
    act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(), openDialog: vi.fn(),
    ctxMenu: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), setDismissed: vi.fn(),
    openDoc: vi.fn(), openAgent: vi.fn(),
  } as unknown as ViewProps;
}

const autori = (zona: HTMLElement) => new Set([...zona.querySelectorAll(".lucru-autor")].map((x) => x.textContent));

describe("Paginile «Acum» și «Echipa»", () => {
  it("fiecare agent apare o dată în tabel; clicul pe el deschide sertarul; aplicațiile au fila lor", async () => {
    const ctx = await makeCtx();
    const { container } = render(<AgentsView ctx={ctx} />);
    const nume = [...container.querySelectorAll(".tabel-echipa .cine b")].map((x) => x.textContent);
    expect(nume.length).toBeGreaterThan(1);
    expect(new Set(nume).size).toBe(nume.length);
    fireEvent.click(container.querySelector(".tabel-echipa .cine")!);
    expect(ctx.openAgent).toHaveBeenCalledWith(nume[0]);
    fireEvent.click(screen.getByRole("tab", { name: "Aplicații" }));
    expect(screen.getByText(/Aplicații ACP descoperite/)).toBeTruthy();
  });

  it("un singur flux pentru toți; alegerea unui agent îl filtrează, «toți» revine", async () => {
    render(<AcumView ctx={await makeCtx()} />);
    fireEvent.click(screen.getByRole("tab", { name: "Flux comun" }));
    const zona = screen.getByRole("region", { name: "Activitatea echipei" });
    await waitFor(() => expect(autori(zona).size).toBeGreaterThan(1));
    const nume = zona.querySelector(".lucru-autor")!.textContent!;
    const alege = within(zona).getByRole("combobox", { name: "Agentul arătat" });
    fireEvent.change(alege, { target: { value: nume } });
    expect(autori(zona)).toEqual(new Set([nume]));
    fireEvent.change(alege, { target: { value: "" } });
    expect(autori(zona).size).toBeGreaterThan(1);
  });

  it("câte o fereastră pe agent; corecția oprește turul, «După tur» doar trimite", async () => {
    localStorage.removeItem("canal.lucru");
    const ctx = await makeCtx();
    const corecteaza = vi.spyOn(ctx.api, "correctAgent");
    const prompt = vi.spyOn(ctx.api, "promptAgent");
    const anuleaza = vi.spyOn(ctx.api, "cancelAgent");
    render(<AcumView ctx={ctx} />);
    const agent = ctx.snap.agents.find((a) => a.turDe)!;
    const fer = screen.getByRole("region", { name: `Fereastra agentului ${agent.handle}` });
    fireEvent.click(within(fer).getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(anuleaza).toHaveBeenCalledWith(ctx.sid, agent.handle));
    const camp = within(fer).getByLabelText(`Corecție pentru ${agent.handle}`);
    await waitFor(() => expect((camp as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(camp, { target: { value: "altfel" } });
    fireEvent.click(within(fer).getByRole("button", { name: "După tur" }));
    await waitFor(() => expect(prompt).toHaveBeenCalledWith(ctx.sid, agent.handle, "altfel"));
    expect(corecteaza).not.toHaveBeenCalled();
    await waitFor(() => expect((camp as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(camp, { target: { value: "oprește" } });
    fireEvent.click(within(fer).getByRole("button", { name: "Oprește și corectează" }));
    await waitFor(() => expect(corecteaza).toHaveBeenCalledWith(ctx.sid, agent.handle, "oprește"));
  });

  it("ordinea ferestrelor se schimbă fără să mute câmpul în care scrii; altă sesiune = câmp gol", async () => {
    localStorage.removeItem("canal.lucru");
    const ctx = await makeCtx();
    const v = render(<AcumView ctx={ctx} />);
    const nume = () => screen.getAllByRole("region", { name: /Fereastra agentului/ }).map((x) => x.getAttribute("aria-label"));
    const inainte = nume();
    const agent = ctx.snap.agents.find((a) => a.turDe)!;
    const camp = () => screen.getByLabelText(`Corecție pentru ${agent.handle}`) as HTMLInputElement;
    camp().focus();
    fireEvent.change(camp(), { target: { value: "neterminat" } });
    const snap = { ...ctx.snap, agents: ctx.snap.agents.map((a) => (a.handle === agent.handle ? { ...a, status: "asteapta-raspuns" as const } : a)) };
    v.rerender(<AcumView ctx={{ ...ctx, snap }} />);
    expect(nume()).toEqual(inainte);
    expect(document.activeElement).toBe(camp());
    v.rerender(<AcumView ctx={{ ...ctx, snap, sid: "alta-sesiune" }} />);
    expect(camp().value).toBe("");
  });

  it("sertarul arată agentul ales, cu filele lui", async () => {
    const ctx = await makeCtx();
    const handle = ctx.snap.agents[0].handle;
    const inchide = vi.fn();
    render(<AgentSertar ctx={ctx} handle={handle} onClose={inchide} />);
    const sertar = screen.getByRole("dialog", { name: `Detalii ${handle}` });
    for (const fila of ["Acum", "Configurare", "Sesiuni", "Terminale"]) {
      fireEvent.click(within(sertar).getByRole("tab", { name: fila }));
    }
    fireEvent.click(within(sertar).getByRole("tab", { name: "Configurare" }));
    expect(within(sertar).getByText(/Trezire|Eliberează memoria/)).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(inchide).toHaveBeenCalled();
  });
});
