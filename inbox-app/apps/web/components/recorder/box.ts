import type { Track } from "@app/core";

/** Pieces of sound that are not written down yet, kept in this browser so that neither a reload nor a lost connection loses them. Gone as soon as they are written down. */
export type Waiting = { key: string; recordingId: string; track: Track; atMs: number; longMs: number; wav: Uint8Array<ArrayBuffer> };

let opening: Promise<IDBDatabase> | null = null;
const open = () => (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("recorder", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("pieces", { keyPath: "key" });
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => { opening = null; reject(request.error); };
}));
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const request = work(db.transaction("pieces", mode).objectStore("pieces"));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
// A browser without storage (a private window in some of them) still records: the pieces then live in memory only.
const memory = new Map<string, Waiting>();
export async function keep(piece: Waiting): Promise<void> {
  await run("readwrite", (store) => store.put(piece)).catch(() => memory.set(piece.key, piece));
}
export async function waiting(): Promise<Waiting[]> {
  const stored = (await run("readonly", (store) => store.getAll()).catch(() => [])) as Waiting[];
  return [...stored, ...memory.values()].sort((a, b) => a.atMs - b.atMs);
}
export async function forget(key: string): Promise<void> {
  memory.delete(key);
  await run("readwrite", (store) => store.delete(key)).catch(() => {});
}
export async function forgetAll(recordingId: string): Promise<void> {
  for (const piece of await waiting()) if (piece.recordingId === recordingId) await forget(piece.key);
}
