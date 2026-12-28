import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { Chat } from "../views/Chat";

async function makeCtx(): Promise<ViewProps> {
  const api = new MockApi();
  const snap = await api.getSnapshot();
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
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

const destinatar = () => screen.getByLabelText("Destinatar") as HTMLSelectElement;

describe("Răspunde la un mesaj: destinatarul devine autorul lui", () => {
  it("«Răspunde» la mesajul unui agent îl alege pe acel agent ca destinatar și trimite către el", async () => {
    const ctx = await makeCtx();
    const post = vi.spyOn(ctx.api, "postMessage");
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    expect(destinatar().value).toBe("toți");
    const m120 = container.querySelector<HTMLElement>("#m120")!;
    const autor = ctx.snap.messages.find((m) => m.n === 120)!.from;
    fireEvent.click(within(m120).getByRole("button", { name: /Răspunde/ }));
    expect(destinatar().value).toBe(autor);
    const ta = container.querySelector("textarea.cta, .composer textarea, textarea")!;
    fireEvent.change(ta, { target: { value: "ok" } });
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(post).toHaveBeenCalled());
    const args = post.mock.calls[0];
    expect(args[3]).toBe(autor);   // destinatar
    expect(args[4]).toBe(120);     // răspuns la #120
    expect(String(args[1])).toContain(`@${autor}`);
  });

  it("anularea răspunsului readuce destinatarul de dinainte", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    fireEvent.click(within(container.querySelector<HTMLElement>("#m120")!).getByRole("button", { name: /Răspunde/ }));
    expect(destinatar().value).not.toBe("toți");
    fireEvent.click(screen.getByRole("button", { name: "Anulează răspunsul" }));
    expect(destinatar().value).toBe("toți");
  });

  it("răspunsul la un mesaj al owner-ului (sau al tău) rămâne către toți", async () => {
    const ctx = await makeCtx();
    const { container } = render(<Chat ctx={ctx} onUnread={vi.fn()} />);
    const mO = ctx.snap.messages.find((m) => m.from === "owner" && container.querySelector(`#m${m.n}`));
    expect(mO).toBeTruthy();
    fireEvent.click(within(container.querySelector<HTMLElement>(`#m${mO!.n}`)!).getByRole("button", { name: /Răspunde/ }));
    expect(destinatar().value).toBe("toți");
  });
});
