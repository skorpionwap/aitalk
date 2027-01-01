import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { md } from "../lib/md";
import { SfatDialog } from "../components/Sfat";

describe("imagini atașate", () => {
  it("marcajul de imagine devine poză, fișierul rămâne marcaj", () => {
    const h = md("iată [[atasament:7:ecran.png]] și [[atasament:8:jurnal.txt]]", false, true);
    expect(h).toContain('data-atas-img="7"');
    expect(h).toContain("[[atasament:8:jurnal.txt]]");
  });
  it("legătura spre o imagine din proiect se vede ca poză, cea externă rămâne legătură", () => {
    expect(md("[captura](docs/e.png)")).toContain('data-img-cale="docs/e.png"');
    expect(md("[x](https://a.ro/e.png)")).toContain("<a href=");
  });
  it("o cale de imagine scrisă între backticks primește și poza", () => {
    expect(md("am salvat `docs/e.png`")).toContain('<code>docs/e.png</code><img data-img-optional="1"');
    expect(md("în `e.png`.")).toContain("<code>e.png</code>.<img");
    expect(md("rulează `cat e.png`")).not.toContain("<img");
    expect(md("`../e.png`")).not.toContain("<img");
  });
});

describe("cere sfat", () => {
  it("fără consilier, îl alegi în fereastră și cererea pleacă la el", async () => {
    const cereSfat = vi.fn().mockResolvedValue(undefined);
    const closeDialog = vi.fn();
    const ctx = {
      sid: "s", api: { cereSfat }, closeDialog, act: async (f: () => Promise<void>) => f(),
      snap: { participants: [{ handle: "a", kind: "agent" }, { handle: "b", kind: "agent" }] },
    } as never;
    render(<SfatDialog ctx={ctx} despre="a" />);
    fireEvent.click(screen.getByRole("button", { name: "Cere sfat" }));
    await waitFor(() => expect(cereSfat).toHaveBeenCalledWith("s", "a", "", "b"));
    expect(closeDialog).toHaveBeenCalled();
  });
});
