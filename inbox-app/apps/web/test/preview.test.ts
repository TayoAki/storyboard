import { expect, it } from "vitest";
import { previewRefusal } from "@/lib/auth/preview";

const basic = (text: string) => `Basic ${Buffer.from(text).toString("base64")}`;

it("asks for the preview password only where one is set", () => {
  const env = { PREVIEW_PASSWORD: "a:long one" };
  expect(previewRefusal(null, {})).toBeNull();
  expect(previewRefusal(basic("me:a:long one"), env)).toBeNull();
  for (const wrong of [null, "", basic("me:"), basic("a:long one"), "Bearer a:long one", basic("me:other")]) {
    expect(previewRefusal(wrong, env)?.status).toBe(401);
  }
  expect(previewRefusal(null, env)?.headers.get("www-authenticate")).toContain("Basic");
});
