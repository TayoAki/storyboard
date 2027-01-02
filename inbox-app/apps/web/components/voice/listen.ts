import { hush } from "./speech";

/**
 * One turn of talking: from "start" until the words are there. Three ways to
 * get the words, one way to use them. While it runs the app says nothing, so
 * that it never hears itself.
 */
export type Engine = "best" | "browser" | "device";
export const MAX_SECONDS = 120;
/** Shorter or quieter than this is a slip of the finger, not speech. */
const LEAST_SECONDS = 0.3;
const SILENT = 0.004;

export type Trouble = "unsupported" | "insecure" | "refused" | "no_mic" | "service" | "offline" | "model" | "nothing";
const SAYS: Record<Trouble, string> = {
  unsupported: "This browser cannot listen. Use a current Chrome, Edge, Safari or Firefox.",
  insecure: "The microphone only works on a secure (https) address.",
  refused: "The microphone is blocked for this site. Allow it in the browser’s address bar, then try again.",
  no_mic: "No microphone was found.",
  service: "What you said could not be turned into words just now. Try again.",
  offline: "There is no connection. Try again when you are online.",
  model: "The listening model could not be loaded on this computer. Choose another way to listen under Voice.",
  nothing: "I did not hear anything.",
};
export class ListenError extends Error {
  constructor(readonly trouble: Trouble, message?: string) {
    super(message ?? SAYS[trouble]);
  }
}

export type ListenOptions = {
  engine: Engine;
  language: string;
  /** End by itself after the person stops talking, and give up when nobody starts. */
  auto?: boolean;
  onLevel?: (level: number) => void;
  onInterim?: (text: string) => void;
  /** The microphone is open. */
  onOpen?: () => void;
  /** The sound is in; the words are being found. `note` when that takes longer than usual. */
  onWorking?: (note?: string) => void;
  /** It ended by itself: silence, or the two minutes. */
  onEnd?: () => void;
};
export type Listening = { stop: () => void; cancel: () => void; /** The words, or null when it was cancelled. */ words: Promise<string | null> };

type Recognizer = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((event: any) => void) | null; onerror: ((event: any) => void) | null; onend: (() => void) | null; onstart: (() => void) | null };
const recognizerKind = (): (new () => Recognizer) | null => (typeof window === "undefined" ? null : ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition ?? null));
const canRecord = () => typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

/** What will really listen: the person's choice where it can be had, otherwise the next best. Null: nothing can. */
export function engineFor(wanted: Engine, ai: boolean): Engine | null {
  if (wanted === "device") return canRecord() ? "device" : null; // never quietly somewhere else: it was chosen so that no sound leaves
  const browser = recognizerKind() ? "browser" : null;
  if (wanted === "best" && ai && canRecord()) return "best";
  return browser ?? (ai && canRecord() ? "best" : canRecord() ? "device" : null);
}

export const fromMedia = (error: unknown): ListenError => {
  if (typeof window !== "undefined" && !window.isSecureContext) return new ListenError("insecure");
  const name = error instanceof DOMException ? error.name : "";
  return new ListenError(name === "NotFoundError" || name === "OverconstrainedError" ? "no_mic" : name === "NotAllowedError" || name === "SecurityError" ? "refused" : "unsupported");
};

/** The sound as the small model wants it: one channel, 16,000 samples a second. */
async function samples(sound: Blob): Promise<Float32Array> {
  const context = new OfflineAudioContext(1, 16_000, 16_000);
  const decoded = await context.decodeAudioData(await sound.arrayBuffer());
  const target = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16_000)), 16_000);
  const source = target.createBufferSource();
  source.buffer = decoded;
  source.connect(target.destination);
  source.start();
  return (await target.startRendering()).getChannelData(0);
}

let worker: Worker | null = null;
let asked = 0;
/** Words from a model that runs on this computer. It is fetched once and kept by the browser. */
export function onThisComputer(sound: Float32Array, language: string, onWorking: (note?: string) => void): Promise<string> {
  worker ??= new Worker(new URL("./device.worker.ts", import.meta.url), { type: "module" });
  const mine = worker;
  const id = ++asked;
  return new Promise((resolve, reject) => {
    const over = () => { mine.removeEventListener("message", hear); mine.removeEventListener("error", broke); };
    const broke = () => { over(); worker?.terminate(); worker = null; reject(new ListenError("model")); };
    const hear = ({ data }: MessageEvent<{ id: number; text?: string; loading?: number; error?: string }>) => {
      if (data.id !== id) return;
      if (data.loading !== undefined) return onWorking(`Loading the listening model, only this once: ${data.loading}%`);
      if (data.error) return broke();
      over();
      resolve(data.text ?? "");
    };
    mine.addEventListener("message", hear);
    mine.addEventListener("error", broke);
    mine.postMessage({ id, sound, language }, [sound.buffer]);
  });
}

export async function byService(sound: Blob, seconds: number, language: string): Promise<string> {
  const answer = await fetch(`/api/voice/hear?${new URLSearchParams({ seconds: seconds.toFixed(1), ...(language ? { language } : {}) })}`, { method: "POST", body: sound, headers: { "content-type": sound.type || "audio/webm" } }).catch(() => null);
  if (!answer) throw new ListenError(navigator.onLine ? "service" : "offline");
  const data = (await answer.json().catch(() => ({}))) as { text?: string; error?: string };
  if (!answer.ok) throw new ListenError("service", data.error);
  return data.text ?? "";
}

/** Records, watching how loud it is, and then asks for the words. */
function record(options: ListenOptions, toWords: (sound: Blob, seconds: number) => Promise<string>): Listening {
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  let ended: "stop" | "cancel" | null = null;
  const tidy: (() => void)[] = [];
  const close = () => { tidy.splice(0).forEach((run) => run()); stream?.getTracks().forEach((track) => track.stop()); };
  const end = (how: "stop" | "cancel") => {
    if (ended) return;
    ended = how;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };
  const words = (async () => {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (error) {
      throw fromMedia(error);
    }
    if (ended) { close(); return null; }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((entry) => MediaRecorder.isTypeSupported(entry));
    const mine = (recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), audioBitsPerSecond: 32_000 }));
    const parts: Blob[] = [];
    mine.ondataavailable = ({ data }) => data.size > 0 && parts.push(data);
    const stopped = new Promise<void>((resolve) => { mine.onstop = () => resolve(); });

    const context = new AudioContext();
    const meter = context.createAnalyser();
    meter.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(meter);
    void context.resume();
    const wave = new Float32Array(meter.fftSize);
    const began = performance.now();
    let loudest = 0;
    let floor = 0.01;
    let spoke = 0;
    let lastSound = began;
    const look = setInterval(() => {
      meter.getFloatTimeDomainData(wave);
      const loud = Math.sqrt(wave.reduce((sum, value) => sum + value * value, 0) / wave.length);
      loudest = Math.max(loudest, loud);
      options.onLevel?.(Math.min(1, loud * 6));
      const now = performance.now();
      // The room's own noise, followed slowly up and quickly down.
      floor = loud < floor ? loud * 0.3 + floor * 0.7 : floor + (loud - floor) * 0.01;
      if (loud > Math.max(0.012, floor * 2.5)) { spoke += 50; lastSound = now; }
      const over = now - began > MAX_SECONDS * 1000 || (options.auto && (spoke >= 150 ? now - lastSound > 1100 : now - began > 8000));
      if (over) { options.onEnd?.(); end("stop"); }
    }, 50);
    tidy.push(() => clearInterval(look), () => void context.close());
    mine.start(250);
    options.onOpen?.();
    await stopped;
    const seconds = (performance.now() - began) / 1000;
    close();
    if (ended === "cancel") return null;
    if (seconds < LEAST_SECONDS || loudest < SILENT || (options.auto && spoke < 150)) throw new ListenError("nothing");
    options.onWorking?.();
    return toWords(new Blob(parts, { type: (mine.mimeType || type || "audio/webm").split(";")[0] }), Math.min(MAX_SECONDS, seconds));
  })().catch((error) => { close(); throw error; });
  return { stop: () => end("stop"), cancel: () => end("cancel"), words };
}

/** The browser's own listening. Some browsers send the sound to their maker for it. */
function recognise(options: ListenOptions): Listening {
  const Kind = recognizerKind()!;
  const recognizer = new Kind();
  let cancelled = false;
  let text = "";
  const words = new Promise<string | null>((resolve, reject) => {
    let problem: ListenError | null = null;
    recognizer.lang = options.language || navigator.language || "en";
    recognizer.interimResults = true;
    recognizer.continuous = !options.auto;
    const limit = setTimeout(() => { options.onEnd?.(); recognizer.stop(); }, MAX_SECONDS * 1000);
    recognizer.onstart = () => options.onOpen?.();
    recognizer.onresult = (event) => {
      text = [...event.results].map((result: any) => result[0].transcript).join(" ").replace(/\s+/g, " ").trim();
      options.onInterim?.(text);
    };
    recognizer.onerror = ({ error }) => {
      if (error === "aborted" || error === "no-speech") return;
      problem = new ListenError(error === "not-allowed" || error === "service-not-allowed" ? "refused" : error === "audio-capture" ? "no_mic" : error === "network" ? "offline" : "service");
    };
    recognizer.onend = () => {
      clearTimeout(limit);
      if (cancelled) return resolve(null);
      if (text) return resolve(text);
      options.onEnd?.();
      reject(problem ?? new ListenError("nothing"));
    };
    try {
      recognizer.start();
    } catch {
      clearTimeout(limit);
      reject(new ListenError("service"));
    }
  });
  return { stop: () => { options.onWorking?.(); recognizer.stop(); }, cancel: () => { cancelled = true; recognizer.abort(); }, words };
}

export function listen(options: ListenOptions): Listening {
  hush();
  if (options.engine === "browser") return recognise(options);
  const language = options.language.slice(0, 2).toLowerCase();
  return record(options, async (sound, seconds) => (options.engine === "device" ? onThisComputer(await samples(sound).catch(() => { throw new ListenError("nothing"); }), language, (note) => options.onWorking?.(note)) : byService(sound, seconds, language)));
}
