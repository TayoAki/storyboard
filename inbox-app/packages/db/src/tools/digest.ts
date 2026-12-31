import { createHash } from "node:crypto";

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** The five things a person approves, and the connection they belong to. */
export type FrozenCall = { connectionId: string; url: string; toolName: string; toolFingerprint: string; argumentsText: string };
/** Changes when anything about what would be sent, or to whom, changes. */
export const callDigest = (call: FrozenCall) => sha256(JSON.stringify([call.connectionId, call.url, call.toolName, call.toolFingerprint, call.argumentsText]));
