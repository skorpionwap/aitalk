import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import type { ViewProps } from "../components/context";
import { InviteAgentDialog } from "../components/Dialogs";

describe("invitarea unui model local", () => {
  it("citește lista instalată, alege un model și nu cere «Acces» sau trezire", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    snap.apps = [{ ...snap.apps[0], preset: "ollama", name: "ollama", installed: true, probed: true,
      models: [{ id: "gemma4:e4b", label: "gemma4:e4b (6.6 GB)", current: true }] }];
    const connectApp = vi.spyOn(api, "connectApp").mockResolvedValue();
    const ctx = { snap, api, sid: snap.session.id, refresh: vi.fn() } as unknown as ViewProps;
    render(<InviteAgentDialog ctx={ctx} />);
    await waitFor(() => expect(connectApp).toHaveBeenCalledWith("ollama"));
    expect(screen.getByText("gemma4:e4b (6.6 GB) (curent)")).toBeTruthy();
    expect(screen.getByDisplayValue("ollama-gemma4-e4b")).toBeTruthy();
    expect(screen.queryByText("Acces")).toBeNull();
    expect(screen.queryByText("Trezire")).toBeNull();
  });
});
