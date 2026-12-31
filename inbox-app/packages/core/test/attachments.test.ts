import { describe, expect, it } from "vitest";
import { ATTACHMENT_LIMITS, cleanFileName, cleanMediaType, extensionOf, fileKind, fileProblem, formatBytes, hasAttachment, type MessageAttachment } from "../src";

const file = (name: string, type = "application/octet-stream", size = 10): MessageAttachment => ({ id: name, name, type, size });

describe("cleanFileName", () => {
  it.each([
    ["report.pdf", "report.pdf"],
    ["../../etc/passwd", "etc_passwd"],
    ["C:\\Users\\me\\x.doc", "C__Users_me_x.doc"],
    ["a\r\nSet-Cookie: x=1.txt", "aSet-Cookie_ x=1.txt"],
    ['quo"te;.pdf', "quo_te;.pdf"],
    ["invoice\u202Efdp.exe", "invoicefdp.exe"], // shown to a reader as "invoiceexe.pdf"
    ["zero\u200Bwidth.pdf", "zerowidth.pdf"],
    [".htaccess", "htaccess"],
    ["name. . .", "name"],
    ["CON.txt", "file-CON.txt"],
    ["com1", "file-com1"],
    ["  spaced   out .pdf ", "spaced out .pdf"],
    ["\ud800broken.pdf", "broken.pdf"],
    ["Größe 日本語.pdf", "Größe 日本語.pdf"],
  ])("%j becomes %j", (raw, clean) => expect(cleanFileName(raw)).toBe(clean));

  it.each([undefined, null, "", "   ", "...", "///", "\u0000\u0007", "\u202e"])("%j becomes a plain name, never an empty one", (raw) => expect(cleanFileName(raw)).toBe("file"));

  it("cuts a long name but keeps its extension, and never splits a character", () => {
    const name = cleanFileName(`${"😀".repeat(400)}.pdf`);
    expect([...name].length).toBeLessThanOrEqual(ATTACHMENT_LIMITS.name);
    expect(name.endsWith("😀.pdf")).toBe(true);
    expect(name).toBe(cleanFileName(name));
  });
  it("gives the same result when run twice", () => {
    for (const raw of ["../a/b.pdf", "CON", " .x. ", "a\u202eb.txt", `${"x".repeat(300)}.${"y".repeat(50)}`]) expect(cleanFileName(cleanFileName(raw))).toBe(cleanFileName(raw));
  });
});

describe("types, sizes and programs", () => {
  it("keeps only a plain media type", () => {
    expect(cleanMediaType("Application/PDF; name=x")).toBe("application/pdf");
    for (const bad of ["text/html\r\nX: 1", "nonsense", "", null, "a/b/c", `text/${"x".repeat(200)}`]) expect(cleanMediaType(bad)).toBe("application/octet-stream");
  });
  it("refuses programs whatever they claim to be, empty files and files that are too big", () => {
    for (const name of ["setup.exe", "photo.jpg.scr", "RUN.BAT", "macro.JS", "x.ps1"]) expect(fileProblem(file(name, "image/png"))).toMatch(/program or a script/);
    expect(fileProblem(file("a.pdf", "", 0))).toMatch(/empty/);
    expect(fileProblem(file("a.pdf", "", ATTACHMENT_LIMITS.file + 1))).toMatch(/up to 8 MB/);
    expect(fileProblem(file("a.pdf", "", ATTACHMENT_LIMITS.file))).toBeNull();
  });
  it("describes sizes", () => expect([0, 840, 12_000, 3_500_000, 15 * 1024 * 1024].map(formatBytes)).toEqual(["0 bytes", "840 bytes", "12 KB", "3.3 MB", "15 MB"]));
  it("reads the last extension only", () => expect(["a.tar.gz", "README", ".env", "x.", "a.PDF"].map(extensionOf)).toEqual(["gz", "", "", "", "pdf"]));
});

describe("hasAttachment, for a rule condition", () => {
  const message = (...attachments: MessageAttachment[]) => ({ attachments });
  it("says whether there is any", () => {
    expect(hasAttachment(message())).toBe(false);
    expect(hasAttachment(message(file("a.pdf")))).toBe(true);
    expect(hasAttachment(message(file("a.pdf")), "  ")).toBe(true);
  });
  it("does not take 'not reported' for 'none'", () => {
    expect(hasAttachment({})).toBeNull();
    expect(hasAttachment({}, "pdf")).toBeNull();
  });
  it("matches kinds and extensions, any of a list", () => {
    const mail = message(file("Budget.XLSX"), file("scan.jpeg"));
    expect(hasAttachment(mail, "pdf")).toBe(false);
    expect(hasAttachment(mail, "pdf, spreadsheet")).toBe(true);
    expect(hasAttachment(mail, "image")).toBe(true);
    expect(hasAttachment(mail, ".xlsx")).toBe(true);
    expect(hasAttachment(mail, "jpeg|docx")).toBe(true);
    expect(hasAttachment(mail, "jpg")).toBe(false);
    expect(hasAttachment(mail, " , |")).toBe(false);
  });
  it("goes by the name, not by what the sender claims; the claim counts only without a known name", () => {
    expect(fileKind(file("invoice.exe", "application/pdf"))).toBe("other");
    expect(hasAttachment(message(file("invoice.exe", "application/pdf")), "pdf")).toBe(false);
    expect(fileKind(file("scan", "application/pdf"))).toBe("pdf");
    expect(fileKind(file("x", "audio/mpeg"))).toBe("audio");
  });
});
