import React from "react";
import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { LucruView } from "../views/Lucru";

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id, dismissed: new Set<string>(), unreadDocs: new Set<string>(),
    act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(), openDialog: vi.fn(),
    ctxMenu: vi.fn(), goTab: vi.fn(), jumpMsg: vi.fn(), replyTo: vi.fn(), setDismissed: vi.fn(),
    setInspector: vi.fn(), openDoc: vi.fn(),
  } as unknown as ViewProps;
}

type Props = React.ComponentProps<typeof LucruView>;
function Cu({ ctx, mod = "flux" }: { ctx: ViewProps; mod?: Props["mod"] }) {
  const [m, setM] = React.useState<Props["mod"]>(mod);
  const [agent, setAgent] = React.useState<string | null>(null);
  return <LucruView ctx={ctx} mod={m} onMod={setM} agent={agent} onAgent={setAgent} />;
}
const autori = (zona: HTMLElement) => new Set([...zona.querySelectorAll(".lucru-autor")].map((x) => x.textContent));

describe("Ecranul «Acum & Echipa»", () => {
  it("fiecare agent apare o dată în listă, în toate filele", async () => {
    const { container } = render(<Cu ctx={await makeCtx()} />);
    for (const fila of ["Atenție & flux live", "Configurare agent", "Aplicații ACP"]) {
      fireEvent.click(screen.getByRole("tab", { name: fila }));
      const nume = [...container.querySelectorAll(".lucru-rand b")].map((x) => x.textContent);
      expect(nume.length).toBeGreaterThan(1);
      expect(new Set(nume).size).toBe(nume.length);
    }
  });

  it("un singur flux pentru toți; clicul pe agent îl filtrează, al doilea clic revine", async () => {
    const { container } = render(<Cu ctx={await makeCtx()} />);
    const zona = screen.getByRole("region", { name: "Activitatea echipei" });
    await waitFor(() => expect(autori(zona).size).toBeGreaterThan(1));
    const nume = zona.querySelector(".lucru-autor")!.textContent!;
    const rand = [...container.querySelectorAll<HTMLElement>(".lucru-rand")]
      .find((r) => r.querySelector("b")!.textContent === nume)!;
    fireEvent.click(rand);
    expect(autori(zona)).toEqual(new Set([nume]));
    fireEvent.click(rand);
    expect(autori(zona).size).toBeGreaterThan(1);
  });

  it("«Configurare agent» arată agentul ales din listă", async () => {
    const { container } = render(<Cu ctx={await makeCtx()} mod="config" />);
    const randuri = container.querySelectorAll<HTMLElement>(".lucru-rand");
    const ultim = randuri[randuri.length - 1];
    fireEvent.click(ultim);
    const nume = ultim.querySelector("b")!.textContent!;
    expect(screen.getByRole("region", { name: new RegExp(`Detalii`) }).textContent).toContain(nume);
    expect(screen.queryByRole("region", { name: "Activitatea echipei" })).toBeNull();
  });
});
