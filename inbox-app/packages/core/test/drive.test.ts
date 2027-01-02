import { describe, expect, it } from "vitest";
import { cleanFolderPath, worthFiling } from "../src";

describe("folders of a drive", () => {
  it("are written one way, without tricks in the name", () => {
    expect(cleanFolderPath(" Finance / Invoices ")).toBe("Finance/Invoices");
    expect(cleanFolderPath("../../etc")).toBe("file/file/etc");
    expect(cleanFolderPath(" / ")).toBeNull();
    expect(cleanFolderPath("a/b/c/d/e/f/g")).toBeNull();
    expect(cleanFolderPath("x".repeat(150) + "/" + "y".repeat(150))).toBeNull();
  });
});
describe("files worth saving", () => {
  const file = (name: string, size = 500_000, type = "application/octet-stream") => ({ name, size, type });
  it("are documents, not the trimmings of an email", () => {
    for (const name of ["invoice.pdf", "scan.jpg", "plan.dwg", "notes"]) expect(worthFiling(file(name)), name).toBe(true);
    for (const name of ["invite.ics", "smime.p7s", "card.vcf", "winmail.dat", "setup.exe"]) expect(worthFiling(file(name)), name).toBe(false);
    expect(worthFiling(file("logo.png", 9_000))).toBe(false);
    expect(worthFiling(file("film.mp4", 80 * 1024 * 1024))).toBe(false);
  });
});
