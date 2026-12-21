import { describe, expect, it } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import App from "../App";
import { mentiuneLaCursor, mentionati } from "../components/Mentiuni";

async function caseta() {
  sessionStorage.setItem("canal-mock", "1");
  localStorage.clear();
  render(<App />);
  return await waitFor(() => screen.getByPlaceholderText(/Scrie ca owner/) as HTMLTextAreaElement);
}
const scrie = (ta: HTMLTextAreaElement, v: string) =>
  fireEvent.change(ta, { target: { value: v, selectionStart: v.length } });

describe("Mențiunile din chat (#150)", () => {
  it("recunoaște «@» doar la început sau după spațiu", () => {
    expect(mentiuneLaCursor("salut @mu", 9)).toEqual({ start: 6, cautat: "mu" });
    expect(mentiuneLaCursor("a@b", 3)).toBeNull();
    expect(mentionati("@muse-2 salut", ["muse", "muse-2"])).toEqual(["muse-2"]);
  });

  it("un agent ales devine destinatarul", async () => {
    const ta = await caseta();
    scrie(ta, "@mus");
    fireEvent.keyDown(ta, { key: "Enter" });
    await waitFor(() => expect(ta.value).toBe("@muse "));
    expect((screen.getByLabelText("Destinatar") as HTMLSelectElement).value).toBe("muse");
    expect(screen.queryByRole("listbox", { name: "Cui îi scrii" })).toBeNull();
  });

  it("mai mulți agenți bifați intră toți, iar mesajul rămâne către toți", async () => {
    const ta = await caseta();
    scrie(ta, "@");
    const casute = screen.getAllByRole("checkbox", { name: /Bifează/ });
    fireEvent.click(casute[0]);
    fireEvent.click(screen.getAllByRole("checkbox", { name: /Bifează/ })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Adaugă 2 agenți" }));
    await waitFor(() => expect(ta.value.match(/@/g)!.length).toBe(2));
    expect((screen.getByLabelText("Destinatar") as HTMLSelectElement).value).toBe("toți");
  });
});
