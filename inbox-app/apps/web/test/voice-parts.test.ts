import { describe, expect, it } from "vitest";
import { ownPart, withOwnPart, withSignature } from "@/components/compose/signature";

describe("changing only what the person wrote", () => {
  const quoted = "On Mon, Ana wrote:\n> Hello";
  it("keeps the signature and the quoted email", () => {
    const body = `${withSignature("Old text", "Sam\nNorthpeak")}\n\n${quoted}`;
    expect(ownPart(body)).toBe("Old text");
    const changed = withOwnPart(body, "New\n\ntext ");
    expect(changed).toBe(`New\n\ntext\n\n-- \nSam\nNorthpeak\n\n${quoted}`);
    expect(ownPart(changed)).toBe("New\n\ntext");
  });
  it("works in an empty reply and in a plain email", () => {
    expect(withOwnPart(`\n\n${quoted}`, "Yes")).toBe(`Yes\n\n${quoted}`);
    expect(ownPart(`\n\n${quoted}`)).toBe("");
    expect(withOwnPart("Old", "New")).toBe("New");
  });
});
