import { describe, expect, it } from "vitest";
import { documentKind, tidyFileName, uniqueNames } from "../src";

const tidy = (name: string, subject = "", naming: "month" | "day" | "name" | "original" = "month", project = "Harbour Street") => tidyFileName(naming, { name, type: "application/pdf", subject, day: "2027-01-05", project });

describe("files of a project", () => {
  it.each([
    ["INV-2041.pdf", "", "invoice"], ["invoice for order 12.pdf", "", "invoice"], ["SignedLease_v2.pdf", "", "contract"], ["Floor plan.png", "", "drawing"],
    ["scan0001.pdf", "Your receipt", "receipt"], ["IMG_2231.jpg", "", "other"], ["oak samples.pdf", "Invoice 7", "other"], ["Inventory.xlsx", "", "other"],
  ])("sorts %s (%s) as %s", (name, subject, kind) => expect(documentKind(name, subject)).toBe(kind));

  it("gives every file one clear name", () => {
    expect(tidy("INV-2041.PDF")).toBe("2027-01 Harbour Street invoice.pdf");
    expect(tidy("INV-2041.pdf", "", "day")).toBe("2027-01-05 Harbour Street invoice.pdf");
    expect(tidy("INV-2041.pdf", "", "name")).toBe("Harbour Street invoice 2027-01.pdf");
    expect(tidy("INV-2041.pdf", "", "original")).toBe("INV-2041.pdf");
    expect(tidy("oak_samples.pdf")).toBe("2027-01 Harbour Street oak samples.pdf");
    expect(tidy("harbour street lights.pdf")).toBe("2027-01 harbour street lights.pdf");
    expect(tidy("scan0001.pdf")).toBe("2027-01 Harbour Street document.pdf");
    expect(tidy("quote.pdf", "", "month", "A/B: shop")).toBe("2027-01 A_B_ shop quote.pdf");
  });

  it("numbers a name that comes twice", () => expect(uniqueNames(["a.pdf", "A.pdf", "b", "a (2).pdf", "b"])).toEqual(["a.pdf", "A (2).pdf", "b", "a (2) (2).pdf", "b (2)"]));
});
