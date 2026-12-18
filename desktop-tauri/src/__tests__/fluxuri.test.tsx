import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { budgetLevel } from "../api/types";
import { AgentsView } from "../views/Agents";
import { CanalView } from "../views/Canal";
import { BrainstormView } from "../views/Brainstorm";
import type { ViewProps } from "../components/context";

async function props(api: MockApi): Promise<ViewProps> {
  const snap = await api.getSnapshot();
  return {
    snap, api, sid: snap.session.id,
    act: async (fn, _s) => { await fn(); },
    openDoc: vi.fn(), goView: vi.fn(),
  };
}

describe("adaptorul mock (aceeași formă ca API-ul real)", () => {
  it("expune cele 6 aplicații cu modele, una nesondată cinstit", async () => {
    const snap = await new MockApi().getSnapshot();
    expect(snap.apps.map((a) => a.preset)).toEqual(
      ["claude", "antigravity", "opencode", "zcode", "codex", "gemini"]);
    expect(snap.apps.find((a) => a.preset === "codex")!.probed).toBe(false);
    expect(snap.apps.find((a) => a.preset === "claude")!.models.length).toBeGreaterThan(1);
  });

  it("invitarea adaugă agentul + mesajul de invitație în canal", async () => {
    const api = new MockApi();
    await api.inviteAgent("s", {
      preset: "opencode", model: "glm-5.3-flash", handle: "oc-test", role: "reviewer",
      mode: "verificare", inviteType: "reviewer", trust: "comentariu",
      budgetTokens: 100_000, task: "recenzie",
    });
    const snap = await api.getSnapshot();
    const agent = snap.agents.find((a) => a.handle === "oc-test")!;
    expect(agent.model).toBe("glm-5.3-flash");
    expect(agent.budgetTokens).toBe(100_000);
    expect(snap.messages.at(-1)!.text).toContain("oc-test");
  });

  it("decizia de permisiune scoate cererea și deblochează agentul", async () => {
    const api = new MockApi();
    let snap = await api.getSnapshot();
    expect(snap.permissions).toHaveLength(1);
    await api.decidePermission("s", snap.permissions[0].id, "allow_once");
    snap = await api.getSnapshot();
    expect(snap.permissions).toHaveLength(0);
    expect(snap.agents.find((a) => a.handle === "opencode-verifier")!.status).toBe("lucreaza");
  });

  it("răspunsul la elicitation ajunge în canal și agentul repornește", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    await api.answerElicitation("s", snap.elicitations[0].id, { criteriu: "Densitate maximă" }, "accept");
    const after = await api.getSnapshot();
    expect(after.elicitations).toHaveLength(0);
    expect(after.messages.at(-1)!.text).toContain("Densitate maximă");
  });

  it("bugetul: avertizare la 80%, depășit la 100%", async () => {
    const snap = await new MockApi().getSnapshot();
    const gemini = snap.agents.find((a) => a.handle === "gemini-consilier")!;
    expect(budgetLevel(gemini)).toBe("atentie"); // 173.8k / 200k
    gemini.usage.inputTokens = 250_000;
    expect(budgetLevel(gemini)).toBe("depasit");
    expect(budgetLevel(snap.agents.find((a) => a.handle === "muse")!)).toBe("fara-buget");
  });

  it("runda oarbă sigilează propunerile noi în faza generare", async () => {
    const api = new MockApi();
    const snap = await api.getSnapshot();
    await api.brainstormAdvance("s", snap.brainstorm!.id, "generare");
    await api.brainstormAddItem("s", snap.brainstorm!.id, "propunere", "idee secretă");
    const after = await api.getSnapshot();
    expect(after.brainstorm!.items.at(-1)!.sealed).toBe(true);
  });
});

describe("regula de rutare owner/agent/canal", () => {
  it("promptul direct ACP nu se duplică în canal", async () => {
    const api = new MockApi();
    const before = (await api.getSnapshot()).messages.length;
    await api.promptAgent("s", "claude-acp", "prompt direct secret");
    const after = await api.getSnapshot();
    expect(after.messages.length).toBe(before);
    expect(after.messages.some((m) => m.text.includes("prompt direct secret"))).toBe(false);
  });

  it("delegarea după regula de rutare pornește agentul potrivit", async () => {
    const api = new MockApi();
    await api.delegate("s", "recenzie", "recenzie pe A10");
    const snap = await api.getSnapshot();
    const agent = snap.agents.find((a) => a.handle === "claude-recenzie")!;
    expect(agent.model).toBe("claude-sonnet-4-5");
    expect(agent.permissionMode).toBe("plan");
  });
});

describe("ecranul de agenți și modele", () => {
  it("arată aplicațiile, modelele și formularul de invitare; invită cu un clic", async () => {
    const api = new MockApi();
    const p = await props(api);
    render(<AgentsView {...p} />);
    expect(screen.getAllByText("Claude Code").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Antigravity").length).toBeGreaterThan(0);
    expect(screen.getByText(/Modele necunoscute până la sondare/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("radio", { name: /Claude Sonnet 4\.5/ })[0]);
    fireEvent.change(screen.getByPlaceholderText(/implementează A5/), { target: { value: "sarcină de test" } });
    fireEvent.click(screen.getByRole("button", { name: /Invită claude-executor/ }));
    await waitFor(async () => {
      const snap = await api.getSnapshot();
      expect(snap.agents.some((a) => a.handle === "claude-executor" && a.model === "claude-sonnet-4-5")).toBe(true);
    });
  });
});

describe("canalul viu", () => {
  it("arată blocajul, permisiunea și formularul de elicitation; aprobă din interfață", async () => {
    const api = new MockApi();
    const p = await props(api);
    render(<CanalView {...p} />);
    expect(screen.getAllByText(/Poarta serială e ocupată/).length).toBeGreaterThan(0);
    expect(screen.getByText(/rm -rf desktop-tauri\/target/)).toBeInTheDocument();
    expect(screen.getByText(/criteriul principal/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Permite o dată" }));
    await waitFor(async () => {
      expect((await api.getSnapshot()).permissions).toHaveLength(0);
    });
  });

  it("filtrează mesajele pe tip", async () => {
    const api = new MockApi();
    render(<CanalView {...(await props(api))} />);
    fireEvent.click(screen.getAllByRole("button", { name: /blocaj \(1/ })[0]);
    expect(screen.getAllByText(/Poarta serială e ocupată/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Planul aprobat/)).not.toBeInTheDocument();
  });
});

describe("brainstorming", () => {
  it("arată fazele, raportul minoritar și calibrarea", async () => {
    const api = new MockApi();
    render(<BrainstormView {...(await props(api))} />);
    expect(screen.getByText(/Generare \(oarbă\)/)).toBeInTheDocument();
    expect(screen.getByText(/Minoritate: densitatea maximă/)).toBeInTheDocument();
    expect(screen.getByText(/scor Brier/)).toBeInTheDocument();
    expect(screen.getAllByText("coloane fixe").length).toBeGreaterThan(0);
  });
});
