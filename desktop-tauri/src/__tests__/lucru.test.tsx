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
    const zona = screen.getByRole("region", { name: "Activitatea echipei" });
    await waitFor(() => expect(autori(zona).size).toBeGreaterThan(1));
    const nume = zona.querySelector(".lucru-autor")!.textContent!;
    const alege = within(zona).getByRole("combobox", { name: "Agentul arătat" });
    fireEvent.change(alege, { target: { value: nume } });
    expect(autori(zona)).toEqual(new Set([nume]));
    fireEvent.change(alege, { target: { value: "" } });
    expect(autori(zona).size).toBeGreaterThan(1);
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
