import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App";

// mock cerut explicit: la cădere de rețea aplicația nu mai trece pe mock din prima (#1 din review), ci după 3 eșecuri
beforeEach(() => sessionStorage.setItem("canal-mock", "1"));
afterEach(() => sessionStorage.removeItem("canal-mock"));

describe("ascunderea chatului sau a lucrului: doar din cele trei vederi din bara de sus", () => {
  it("vederile comută zonele, iar antetul chatului nu mai are butoane duble", async () => {
    localStorage.clear();
    render(<App />);
    fireEvent.click(await screen.findByLabelText("Doar lucru, fără chat (Ctrl+1)"));
    expect(document.body.classList.contains("chat-hidden")).toBe(true);
    fireEvent.click(screen.getByLabelText("Doar chat, pe tot ecranul (Ctrl+2)"));
    expect(document.body.classList.contains("work-hidden")).toBe(true);
    expect(document.body.classList.contains("chat-hidden")).toBe(false);
    fireEvent.click(screen.getByLabelText("Chat și lucru"));
    expect(document.body.classList.contains("work-hidden")).toBe(false);
    expect(screen.queryByLabelText("Ascunde coloana de chat")).toBeNull();
    expect(screen.queryByLabelText("Ascunde zona de lucru")).toBeNull();
  });
});

describe("întoarcerea la ultimul mesaj", () => {
  it("butonul apare când urci în chat și dispare după apăsare", async () => {
    localStorage.clear();
    render(<App />);
    await screen.findByLabelText("Chat și lucru");
    const log = document.querySelector(".logwrap > .log") as HTMLElement;
    Object.defineProperty(log, "scrollHeight", { value: 2000, configurable: true });
    Object.defineProperty(log, "clientHeight", { value: 400, configurable: true });
    log.scrollTop = 100;
    fireEvent.scroll(log);
    fireEvent.click(await screen.findByTitle("Mergi la ultimul mesaj"));
    expect(log.scrollTop).toBe(2000);
    expect(screen.queryByTitle("Mergi la ultimul mesaj")).toBeNull();
  });
});

describe("scurtături: Esc dintr-un câmp de text și Ctrl+K", () => {
  it("Esc în compozitor nu închide panoul lateral; Esc în afara câmpurilor îl închide", async () => {
    localStorage.clear();
    render(<App />);
    await screen.findByLabelText("Chat și lucru");
    fireEvent.keyDown(window, { key: "i", ctrlKey: true });
    await waitFor(() => expect(document.body.classList.contains("dock-open")).toBe(true));
    const camp = document.querySelector("textarea") as HTMLTextAreaElement;
    camp.focus();
    fireEvent.keyDown(camp, { key: "Escape" });
    expect(document.body.classList.contains("dock-open")).toBe(true);
    camp.blur();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(document.body.classList.contains("dock-open")).toBe(false));
  });
});
