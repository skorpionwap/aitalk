import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { BrainstormView } from "../views/Brainstorm";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({ mock: false })), isTauri: vi.fn(() => false) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

describe("brainstormingul are fir propriu", () => {
  it("arată discuția și trimite mesajele în fir, nu în chat", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    snap.brainstorm!.fir = [{ n: 1, from: "claude", to: "toți", text: "am o întrebare despre cost", at: "" }];
    const ctx = {
      snap, api, sid: snap.session.id, act: async (fn: () => Promise<unknown>) => { await fn(); },
      toast: vi.fn(), openDialog: vi.fn(), closeDialog: vi.fn(), jumpMsg: vi.fn(),
    } as unknown as ViewProps;
    const inFir = vi.spyOn(api, "brainstormPost");
    const inChat = vi.spyOn(api, "postMessage");
    render(<BrainstormView ctx={ctx} />);
    expect(screen.getByText("am o întrebare despre cost")).toBeTruthy();
    const camp = screen.getByLabelText("Mesaj în brainstorming");
    fireEvent.change(camp, { target: { value: "gândiți-vă la cost" } });
    fireEvent.keyDown(camp, { key: "Enter" });
    await waitFor(() => expect(inFir).toHaveBeenCalledWith(ctx.sid, snap.brainstorm!.id, "gândiți-vă la cost"));
    expect(inChat).not.toHaveBeenCalled();
  });
});
