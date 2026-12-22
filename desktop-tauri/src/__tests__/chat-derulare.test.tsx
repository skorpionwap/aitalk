import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import type { Message } from "../api/types";
import { Chat } from "../views/Chat";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({})), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const mesaj = (n: number, base: Message): Message => ({ ...base, n, text: `mesaj ${n}` });

describe("derularea automată a chatului", () => {
  it("coboară la fund și când fereastra de 200 de mesaje alunecă (numărul rămâne același)", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    const baza = snap.messages[0];
    const fereastra = (de: number) => Array.from({ length: 200 }, (_, i) => mesaj(de + i, baza));
    const ctx = (mesaje: Message[]) => ({
      snap: { ...snap, messages: mesaje, counts: { ...snap.counts, c: 600 } }, api, sid: snap.session.id,
      act: async (fn: () => Promise<void>) => { await fn(); }, toast: vi.fn(), openDoc: vi.fn(), goTab: vi.fn(),
      jumpMsg: vi.fn(), replyTo: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(), ctxMenu: vi.fn(),
      dismissed: new Set(), setDismissed: vi.fn(), unreadDocs: new Set(), markDocSeen: vi.fn(),
      docName: null, setDocName: vi.fn(), wideRead: false, setWideRead: vi.fn(),
      inspector: null, setInspector: vi.fn(), refresh: vi.fn(),
    }) as unknown as ViewProps;

    Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get() { return 5000; } });
    const { container, rerender } = render(<Chat ctx={ctx(fereastra(1))} onUnread={vi.fn()} />);
    const log = container.querySelector(".log") as HTMLElement;
    expect(log.scrollTop).toBe(5000);
    log.scrollTop = 4990; // încă lângă fund, deci nu e «plecat în istoric»
    rerender(<Chat ctx={ctx(fereastra(2))} onUnread={vi.fn()} />); // a venit #201, #1 a ieșit: tot 200 de mesaje
    expect(log.scrollTop).toBe(5000);
  });
});
