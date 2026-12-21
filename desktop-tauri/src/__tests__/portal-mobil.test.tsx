import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { MockApi } from "../api/mock";
import { PortalMobil } from "../components/PortalMobil";

describe("Butonul «Telefon»", () => {
  it("pornește portalul, arată adresa și avertismentul, apoi îl oprește", async () => {
    render(<PortalMobil api={new MockApi()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Telefon: oprit" }));
    expect(screen.getByText(/Fără parolă/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pornește" }));
    expect(await screen.findByText("http://192.168.1.20:8767")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Telefon: pornit" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Oprește" }));
    expect(await screen.findByRole("button", { name: "Telefon: oprit" })).toBeTruthy();
  });

  it("eroarea de pornire se vede și starea rămâne «oprit»", async () => {
    const api = new MockApi();
    api.setMobil = vi.fn(async () => { throw new Error("portul e ocupat"); });
    render(<PortalMobil api={api} />);
    fireEvent.click(await screen.findByRole("button", { name: "Telefon: oprit" }));
    fireEvent.click(screen.getByRole("button", { name: "Pornește" }));
    expect((await screen.findByRole("alert")).textContent).toContain("portul e ocupat");
    expect(screen.getByRole("button", { name: "Telefon: oprit" })).toBeTruthy();
  });
});
