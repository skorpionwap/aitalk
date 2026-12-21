import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { DeleteSessionDialog, StopPortalDialog } from "../components/Dialogs";
import { SetariView } from "../views/Rest";

/* L1 (#93): nucleul refuză ștergerea/oprirea cât un agent lucrează. Dialogul arată
 * motivul, nu pretinde că a reușit și oferă forțarea ca al doilea pas. */

const REFUZ = "agenți ocupați: «fals» (tur în curs). Așteaptă să termine și reîncearcă, sau forțează oprirea";

async function makeCtx(api: MockApi): Promise<ViewProps> {
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id,
    act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(), closeDialog: vi.fn(),
  } as unknown as ViewProps;
}

const refuzaFaraFortare = () => vi.fn(async (...args: unknown[]) => {
  if (!args.includes(true)) throw new Error(REFUZ);
});

describe("Închiderea cu agenți ocupați", () => {
  it("oprirea portalului refuzată nu afișează «oprit»; forțarea reușește", async () => {
    const api = new MockApi();
    api.stopPortal = refuzaFaraFortare();
    const onStopped = vi.fn();
    render(<StopPortalDialog ctx={await makeCtx(api)} onStopped={onStopped} />);
    fireEvent.click(screen.getByRole("button", { name: /Oprește portalul/ }));
    expect(await screen.findByText(/«fals» \(tur în curs\)/)).toBeTruthy();
    expect(onStopped).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Forțează oprirea/ }));
    await waitFor(() => expect(onStopped).toHaveBeenCalled());
    expect(api.stopPortal).toHaveBeenLastCalledWith(true);
  });

  it("ștergerea refuzată păstrează sesiunea; forțarea o șterge", async () => {
    const api = new MockApi();
    api.deleteSession = refuzaFaraFortare();
    const onDeleted = vi.fn();
    const ctx = await makeCtx(api);
    render(<DeleteSessionDialog ctx={ctx} sid={ctx.sid} name="s" onDeleted={onDeleted} />);
    fireEvent.click(screen.getByRole("button", { name: /Șterge definitiv/ }));
    expect(await screen.findByText(/«fals» \(tur în curs\)/)).toBeTruthy();
    expect(onDeleted).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Forțează oprirea/ }));
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(api.deleteSession).toHaveBeenLastCalledWith(ctx.sid, true);
  });
});

describe("Închide sesiunea din pagina de setări", () => {
  it("refuzul arată motivul și oferă forțarea", async () => {
    const api = new MockApi();
    api.updateSession = vi.fn(async (_s: string, p: { forteaza?: boolean }) => {
      if (!p.forteaza) throw new Error(REFUZ);
    });
    const ctx = await makeCtx(api);
    ctx.act = async (fn: () => Promise<void>) => { await fn().catch(() => {}); };
    render(<SetariView ctx={ctx} onSessionDeleted={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Închide sesiunea/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Forțează oprirea și închide/ }));
    await waitFor(() => expect(api.updateSession).toHaveBeenLastCalledWith(ctx.sid, { closed: true, forteaza: true }));
  });
});
