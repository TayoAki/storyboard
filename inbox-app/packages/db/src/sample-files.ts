import { crc32, deflateSync } from "node:zlib";

/** Real files for the sample mailbox, made here so that nothing has to be shipped: a picture, a PDF and a table. */

const chunk = (name: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(name, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body) >>> 0, body.length + 4);
  return out;
};

/** A PNG of hills under an evening sky. `tone` (0 to 1) moves the sun and the colours, so that several differ. */
export function samplePicture(tone: number, width = 960, height = 600): Buffer {
  const sun = { x: width * (0.25 + tone * 0.5), y: height * 0.38, r: height * 0.09 };
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0, at = 0; y < height; y++) {
    raw[at++] = 0;
    for (let x = 0; x < width; x++) {
      const far = height * (0.58 + 0.05 * Math.sin(x / 120 + tone * 6));
      const near = height * (0.74 + 0.07 * Math.sin(x / 190 + 2 + tone * 4));
      const down = y / height;
      const color = y > near ? [38, 74, 58] : y > far ? [84, 122, 96] : Math.hypot(x - sun.x, y - sun.y) < sun.r ? [255, 236, 190] : [236 - 40 * tone, 150 + 90 * down, 120 + 110 * (1 - down)];
      for (const part of color) raw[at++] = Math.round(part);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A one-page PDF with a title and a few lines (plain Latin letters only). It is at least `size` bytes long. */
export function samplePdf(title: string, lines: string[], size = 0): Buffer {
  const safe = (text: string) => text.replace(/[^\x20-\x7e]/g, "?").replace(/[\\()]/g, "\\$&");
  const page = `BT /F1 20 Tf 72 760 Td (${safe(title)}) Tj /F1 11 Tf 0 -16 Td ${lines.map((line) => `0 -18 Td (${safe(line)}) Tj`).join(" ")} ET`;
  const stream = (text: string) => `<< /Length ${text.length} >>\nstream\n${text}\nendstream`;
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    stream(page), "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", ...(size > 0 ? [stream(" ".repeat(size))] : []),
  ];
  let out = "%PDF-1.4\n";
  const places = objects.map((object, index) => {
    const at = out.length;
    out += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const end = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${end}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

export const sampleTable = () => Buffer.from("item,quantity,price\nOak chairs,6,540.00\nTable oil,2,24.50\nDelivery,1,35.00\n", "utf8");
