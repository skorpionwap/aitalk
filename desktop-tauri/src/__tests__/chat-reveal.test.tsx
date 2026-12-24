import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App";

// mock cerut explicit: la cădere de rețea aplicația nu mai trece pe mock din prima (#1 din review), ci după 3 eșecuri
beforeEach(() => sessionStorage.setItem("canal-mock", "1"));
afterEach(() => sessionStorage.removeItem("canal-mock"));

describe("chat ascuns: butonul de reafișare e lângă cel de ascundere", () => {
  it("«Ascunde» din antetul chatului îl scoate, «Arată chatul» apare sus în zona de lucru și îl readuce", async () => {
    localStorage.clear();
    render(<App />);
    fireEvent.click(await screen.findByLabelText("Ascunde coloana de chat"));
    const arata = await screen.findByLabelText("Arată chatul");
    expect(arata.closest(".work")).toBeTruthy();
    expect(document.body.classList.contains("chat-hidden")).toBe(true);
    fireEvent.click(arata);
    expect(await screen.findByLabelText("Ascunde coloana de chat")).toBeTruthy();
    expect(document.body.classList.contains("chat-hidden")).toBe(false);
  });

  it("zona de lucru: buton în antetul chatului, iar cele două zone nu pot fi ascunse împreună", async () => {
    localStorage.clear();
    render(<App />);
    fireEvent.click(await screen.findByLabelText("Ascunde zona de lucru"));
    expect(document.body.classList.contains("work-hidden")).toBe(true);
    // chatul rămâne singur: butonul lui de ascundere readuce zona de lucru, nu lasă ecranul gol
    fireEvent.click(screen.getByLabelText("Ascunde coloana de chat"));
    expect(document.body.classList.contains("work-hidden")).toBe(false);
    expect(document.body.classList.contains("chat-hidden")).toBe(true);
    fireEvent.click(await screen.findByLabelText("Arată chatul"));
    fireEvent.click(await screen.findByLabelText("Ascunde zona de lucru"));
    fireEvent.click(await screen.findByLabelText("Arată zona de lucru"));
    expect(document.body.classList.contains("work-hidden")).toBe(false);
  });
});

describe("scurtături: Esc dintr-un câmp de text și Ctrl+K", () => {
  it("Esc în compozitor nu închide panoul lateral; Esc în afara câmpurilor îl închide", async () => {
    localStorage.clear();
    render(<App />);
    await screen.findByLabelText("Ascunde coloana de chat");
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
