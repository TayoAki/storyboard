import { lookup as systemLookup } from "node:dns";
import { request } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";

/**
 * Fetching a picture that an email asks for, on the reader's behalf. The
 * address was chosen by a stranger, so this must never become a way to reach
 * what only this server can reach, and must tell the stranger as little as
 * possible about the reader:
 *
 * - https on port 443 only (an http address is tried as https), no redirects;
 * - the name is looked up once, every address it has must be public, and the
 *   connection is made to the very address that was checked. It is checked a
 *   third time on the open connection;
 * - a fixed set of request headers: no cookies, no referrer, no language;
 * - the answer must be a PNG, JPEG, GIF or WebP by its first bytes, whatever
 *   it claims to be, and small. SVG is refused: it is a document;
 * - reading stops at the size limit and at the time limit.
 *
 * What it cannot prevent: the sender learns that the picture was fetched,
 * and so probably that the email was opened, and sees this server's address.
 * That is why nothing is fetched until the reader asks.
 */
export const PICTURE_LIMITS = { bytes: 2 * 1024 * 1024, allBytes: 8 * 1024 * 1024, eachMs: 6_000, allMs: 15_000, count: 40, atOnce: 5 } as const;

const closed = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.31.196.0", 24], ["192.52.193.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["192.175.48.0", 24], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) closed.addSubnet(net, bits, "ipv4");
/** Only 2000::/3 is public at all. Inside it, these are not, or lead back to IPv4 addresses (6to4, Teredo). */
const open6 = new BlockList();
open6.addSubnet("2000::", 3, "ipv6");
const closed6 = new BlockList();
for (const [net, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]] as const) closed6.addSubnet(net, bits, "ipv6");

/** True for an address on the public internet. Anything private, local, reserved or unclear is not. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) return !closed.check(address, "ipv4");
  if (kind === 6) return !address.includes("%") && open6.check(address, "ipv6") && !closed6.check(address, "ipv6");
  return false;
}

export class PictureRefused extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "PictureRefused";
  }
}

const isType = (bytes: Buffer): string | null => {
  if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  if (/^GIF8[79]a$/.test(bytes.toString("latin1", 0, 6))) return "gif";
  if (bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
};

/** For tests only: a stand-in for the network. Production code passes none of it. */
export type PictureNetwork = { lookup?: LookupFunction; allow?: (address: string) => boolean; port?: number; ca?: string | Buffer };

/** The parsed address, or why it is not fetched. */
export function pictureUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new PictureRefused("not an address");
  }
  if (url.protocol === "http:" && !url.port) url.protocol = "https:";
  if (url.protocol !== "https:" || url.port || url.username || url.password) throw new PictureRefused("not a plain https address");
  return url;
}

/** One picture as "data:image/…". Throws PictureRefused, or a network error. */
export function fetchPicture(raw: string, network: PictureNetwork = {}): Promise<string> {
  const url = pictureUrl(raw);
  const allowed = network.allow ?? isPublicAddress;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // A bare number is never looked up, so it is checked here.
  if (isIP(host) && !allowed(host)) return Promise.reject(new PictureRefused("a private address"));

  /** Every address of the name has to be public: one private one among them is a sign of a trick. */
  const lookup: LookupFunction = (name, options, done) =>
    (network.lookup ?? (systemLookup as unknown as LookupFunction))(name, { ...options, all: true }, (error, found) => {
      if (error) return done(error, "", 0);
      const list = (Array.isArray(found) ? found : [{ address: String(found), family: isIP(String(found)) }]).filter((entry) => entry.address);
      if (list.length === 0 || !list.every((entry) => allowed(entry.address))) return done(new PictureRefused("a private address"), "", 0);
      if ((options as { all?: boolean }).all) return (done as unknown as (error: null, list: unknown) => void)(null, list);
      done(null, list[0]!.address, list[0]!.family);
    });

  return new Promise((resolve, reject) => {
    const call = request(
      {
        host, port: network.port ?? 443, path: `${url.pathname}${url.search}`, method: "GET", agent: false, lookup, ca: network.ca,
        ...(isIP(host) ? {} : { servername: host }),
        headers: { host: url.host, accept: "image/png, image/jpeg, image/gif, image/webp", "user-agent": "InboxPictures/1", connection: "close" },
      },
      (answer) => {
        const stop = (reason: string) => call.destroy(new PictureRefused(reason));
        const address = answer.socket.remoteAddress ?? "";
        if (!allowed(address.replace(/^::ffff:(?=\d+\.)/i, ""))) return stop("a private address");
        if (answer.statusCode !== 200) return stop(answer.statusCode && answer.statusCode >= 300 && answer.statusCode < 400 ? "a redirect" : `answer ${answer.statusCode}`);
        if (Number(answer.headers["content-length"] ?? 0) > PICTURE_LIMITS.bytes) return stop("too large");
        if (!/^image\//i.test(answer.headers["content-type"] ?? "image/")) return stop("not a picture");
        // Nothing was asked for in a packed form, and none is unpacked.
        if (answer.headers["content-encoding"] && answer.headers["content-encoding"] !== "identity") return stop("a packed answer");
        const chunks: Buffer[] = [];
        let size = 0;
        answer.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > PICTURE_LIMITS.bytes) return stop("too large");
          chunks.push(chunk);
          if (size - chunk.length < 12 && size >= 12 && !isType(Buffer.concat(chunks).subarray(0, 12))) stop("not a picture");
        });
        answer.on("end", () => {
          const bytes = Buffer.concat(chunks);
          const type = isType(bytes);
          if (!type || !answer.complete) return reject(new PictureRefused("not a picture"));
          resolve(`data:image/${type};base64,${bytes.toString("base64")}`);
        });
        answer.on("error", reject);
      },
    );
    const timer = setTimeout(() => call.destroy(new PictureRefused("too slow")), PICTURE_LIMITS.eachMs);
    call.on("close", () => clearTimeout(timer));
    call.on("error", reject);
    call.end();
  });
}

export type FetchedPictures = { pictures: Map<string, string>; /** Address and reason, for those that are not shown. */ refused: { url: string; reason: string }[] };

/** The pictures of one email, a few at a time, within limits for all of them together. */
export async function fetchPictures(urls: string[], network: PictureNetwork = {}): Promise<FetchedPictures> {
  const pictures = new Map<string, string>();
  const refused: FetchedPictures["refused"] = [];
  const queue = urls.slice(0, PICTURE_LIMITS.count);
  for (const url of urls.slice(PICTURE_LIMITS.count)) refused.push({ url, reason: "too many pictures" });
  const until = Date.now() + PICTURE_LIMITS.allMs;
  let bytes = 0;
  const work = async () => {
    for (let url = queue.shift(); url !== undefined; url = queue.shift()) {
      if (Date.now() > until || bytes > PICTURE_LIMITS.allBytes) {
        refused.push({ url, reason: bytes > PICTURE_LIMITS.allBytes ? "too much altogether" : "too slow" });
        continue;
      }
      try {
        const picture = await fetchPicture(url, network);
        bytes += picture.length * 0.75;
        pictures.set(url, picture);
      } catch (error) {
        refused.push({ url, reason: error instanceof PictureRefused ? error.message : "could not be reached" });
      }
    }
  };
  await Promise.all(Array.from({ length: PICTURE_LIMITS.atOnce }, work));
  return { pictures, refused };
}
