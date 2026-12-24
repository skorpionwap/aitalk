import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { InviteAgentDialog, handleAuto } from "../components/Dialogs";
import type { ViewProps } from "../components/context";

describe("handle propus la invitare: aplicație + model", () => {
  it("combină aplicația cu modelul, în caractere valide", () => {
    expect(handleAuto("opencode", "opencode/glm-4.6-free", [])).toBe("opencode-glm-4-6-free");
    expect(handleAuto("claude", "anthropic/claude-sonnet-4-20250929", [])).toBe("claude-sonnet-4");
    expect(handleAuto("ollama", "gemma4:12b", [])).toBe("ollama-gemma4-12b");
    expect(handleAuto("zcode", "", [])).toBe("zcode");
    expect(handleAuto("claude", "claude", [])).toBe("claude");
  });
  it("respectă limita de 40 și evită handle-urile deja luate", () => {
    const lung = handleAuto("opencode", "x".repeat(80), []);
    expect(lung.length).toBeLessThanOrEqual(40);
    expect(handleAuto("zcode", "glm-5", ["zcode-glm-5"])).toBe("zcode-glm-5-2");
    expect(handleAuto("zcode", "glm-5", ["zcode-glm-5", "zcode-glm-5-2"])).toBe("zcode-glm-5-3");
  });

  async function ctxCu(modele: Record<string, string[]>) {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    snap.apps = Object.entries(modele).map(([preset, ids]) => ({ ...snap.apps[0], preset: preset as never, name: preset,
      installed: true, probed: true, models: ids.map((id, i) => ({ id, label: id, current: i === 0 })) }));
    return { snap, api, sid: snap.session.id, refresh: () => {} } as unknown as ViewProps;
  }

  it("se rescrie când schimbi aplicația sau modelul, cât timp nu l-ai editat", async () => {
    const ctx = await ctxCu({ zcode: ["glm-5", "glm-4"], opencode: ["big-pickle"] });
    render(<InviteAgentDialog ctx={ctx} />);
    await waitFor(() => expect(screen.getByDisplayValue("zcode-glm-5")).toBeTruthy());
    const [app, model] = screen.getAllByRole("combobox");
    fireEvent.change(model, { target: { value: "glm-4" } });
    await waitFor(() => expect(screen.getByDisplayValue("zcode-glm-4")).toBeTruthy());
    fireEvent.change(app, { target: { value: "opencode" } });
    await waitFor(() => expect(screen.getByDisplayValue("opencode-big-pickle")).toBeTruthy());
  });

  it("un handle scris de mână rămâne, iar golit revine la propunere", async () => {
    const ctx = await ctxCu({ zcode: ["glm-5", "glm-4"] });
    render(<InviteAgentDialog ctx={ctx} />);
    const camp = await screen.findByDisplayValue("zcode-glm-5");
    fireEvent.change(camp, { target: { value: "revizor" } });
    fireEvent.change(screen.getAllByRole("combobox")[1], { target: { value: "glm-4" } });
    expect(screen.getByDisplayValue("revizor")).toBeTruthy();
    fireEvent.change(screen.getByDisplayValue("revizor"), { target: { value: "" } });
    await waitFor(() => expect(screen.getByDisplayValue("zcode-glm-4")).toBeTruthy());
  });
});
