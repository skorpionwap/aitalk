import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { DocsView } from "../views/Docs";
import { SetariView } from "../views/Rest";

async function ctxCu(modificari: (snap: Awaited<ReturnType<MockApi["getSnapshot"]>>) => void) {
  const api = new MockApi();
  const snap = await api.getSnapshot();
  modificari(snap);
  const ctx = {
    snap, api, sid: snap.session.id,
    act: async (fn: () => Promise<void>) => { await fn(); },
    toast: vi.fn(), refresh: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(),
    setInspector: vi.fn(), goTab: vi.fn(), unreadDocs: new Set<string>(), markDocSeen: vi.fn(),
  } as unknown as ViewProps;
  return { api, snap, ctx };
}

describe("val2 frontend", () => {
  it("E-C1: Editarea e dezactivată cât documentul nu e încărcat", async () => {
    const { ctx, api } = await ctxCu(() => {});
    // încărcarea nu se termină niciodată: documentul rămâne neîncărcat
    vi.spyOn(api, "readDoc").mockReturnValue(new Promise<string>(() => {}));
    render(<DocsView ctx={ctx} />);
    const btn = await screen.findByText(/Editează/);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it("E-C2: regulile neîncărcate nu pot fi salvate peste cele reale", async () => {
    const { ctx } = await ctxCu((snap) => { snap.rulesLoaded = false; snap.rules = ""; });
    render(<SetariView ctx={ctx} onSessionDeleted={() => {}} />);
    const btn = screen.getByText("Salvează regulile") as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText(/nu s-au putut încărca/)).toBeTruthy();
  });

  it("E-M19: Activitatea nu injectează HTML din date", async () => {
    const { ctx } = await ctxCu((snap) => {
      snap.messages = [{ n: 1, de: "A", to: "<img src=x onerror=alert(1)>",
        type: "info", text: "salut", ts: new Date().toISOString() } as never];
    });
    const { ActivitateView } = await import("../views/Rest");
    const { container } = render(<ActivitateView ctx={ctx} />);
    expect(container.querySelector("img")).toBeNull();
  });
});
