import { describe, expect, it } from "vitest";
import { bareCode, isQuietName, previewKind, signInCode } from "../src";

const code = (subject: string, text = "") => signInCode({ subject, text });

describe("the code in a sign-in email", () => {
  it.each([
    ["Your verification code is 418 207", "", "418 207"],
    ["418207 is your Cloudnotes verification code", "", "418207"],
    ["Your sign-in code", "Hi Robin,\n\nEnter this code to finish signing in:\n\n  582913\n\nIt works for ten minutes.", "582913"],
    ["Sign in to Lantern", "Your one-time code: K7Q-2MX. It expires in 10 minutes.", "K7Q-2MX"],
    ["Security code", "Use security code 4471 to log in. Never share it.", "4471"],
    ["G-771204 is your verification code", "", "G-771204"],
    ["Confirm your email", "Please verify your email address. Your code is 90317.", "90317"],
    ["Log in to Fieldnotes", "Here is the one-time password you asked for on 3 March 2026:\n\n61204418", "61204418"],
    ["Ihr Bestätigungscode", "Ihr Bestätigungscode lautet: 903 112", "903 112"],
    ["Tu código de verificación es 55120", "", "55120"],
    ["Votre code de connexion", "Votre code de connexion est le 774 120.", "774 120"],
    ["Your login code", "Your login code:\r\nX4T9QP\r\n", "X4T9QP"],
  ])("finds it in “%s”", (subject, text, expected) => expect(code(subject, text)).toBe(expected));

  it.each([
    ["Your receipt from Northwind (#48213)", "Order 48213. Total paid: £120.00"],
    ["Use promo code SAVE20 today", "Sign in to your account and use discount code SAVE20 at checkout. 20% off until 2026."],
    ["Your booking is confirmed", "Booking code: QX7T2M. Sign in to manage your trip."],
    ["Code review on Tuesday", "Can we do the code review at 1430? Sign in to the tracker first."],
    ["New sign-in to your account", "Someone signed in on 12 March 2026 from 203.0.113.9. If this was you, do nothing."],
    ["Security code policy", "From 2027 every team has to change its security code policy. See page 12."],
    ["Lunch?", "Shall we meet at 1230? The door code is on the wall."],
    ["Parcel", "Tracking code 99812345. Verify your address."],
    ["Verify your email", "Click https://app.example.test/verify?code=418207 to confirm your email."],
    ["The access code changed", "Ask me for the access code. We have 1200 people coming and £4500 to spend."],
    ["", ""],
  ])("finds nothing in “%s”", (subject, text) => expect(code(subject, text)).toBeNull());

  it("copies without the space, and keeps a dash", () => {
    expect([bareCode("418 207"), bareCode("K7Q-2MX"), bareCode("90317")]).toEqual(["418207", "K7Q-2MX", "90317"]);
  });
  it("stays quick on long and odd text", () => {
    const started = Date.now();
    for (const text of ["code ".repeat(2000), "verification code " + "a b ".repeat(2000), "1 ".repeat(4000), "A1B2-".repeat(1000)]) code("Your verification code", text);
    expect(Date.now() - started).toBeLessThan(500);
  });
});

it("knows the names of mail that can wait", () => {
  expect(["Newsletters", " newsletter", "MARKETING", "CATEGORY_PROMOTIONS", "Notifications"].every(isQuietName)).toBe(true);
  expect(["Customers", "Receipts", "Work", "", "Newsletter ideas"].some(isQuietName)).toBe(false);
});

it("knows which files can be looked at", () => {
  const kind = (name: string, type = "") => previewKind({ name, type });
  expect([kind("a.PDF"), kind("a.jpeg"), kind("notes.txt"), kind("list.csv"), kind("scan", "image/png"), kind("doc", "application/pdf; x=1")]).toEqual(["pdf", "picture", "text", "text", "picture", "pdf"]);
  // A page or a drawing can carry scripts; and the name wins over what the sender claimed.
  for (const [name, type] of [["a.html", "text/plain"], ["a.svg", "image/png"], ["a.docx", ""], ["a.zip", "image/png"], ["x", "image/svg+xml"], ["x", "text/html"]]) expect(kind(name!, type), name).toBeNull();
});
