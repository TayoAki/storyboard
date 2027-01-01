import { createResampler, Cutter, type Piece, type Track } from "@app/core";

/** Opens the microphone and the sound of a call, and gives their stretches of talking as they end. */

export type SoundTrouble = "insecure" | "unsupported" | "no_mic" | "mic_refused" | "call_refused" | "call_silent" | "file";
const SAYS: Record<SoundTrouble, string> = {
  insecure: "Recording only works on a secure (https) address.",
  unsupported: "This browser cannot record. Use a current Chrome or Edge on a computer.",
  no_mic: "No microphone was found.",
  mic_refused: "The microphone is blocked for this site. Allow it in the browser’s address bar, then try again.",
  call_refused: "No tab or screen was chosen, so the call cannot be heard. Press Start again and choose the tab of the call.",
  call_silent: "What you chose came without sound. Press Start again, choose the tab of the call, and switch on “Also share tab audio” in the same window.",
  file: "This file could not be read. Try an MP3, M4A, WAV or MP4 file.",
};
export class SoundError extends Error {
  constructor(readonly trouble: SoundTrouble) {
    super(SAYS[trouble]);
  }
}
export const canHearCalls = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

// Runs beside the page, so that it goes on when the tab is in the background. It sends silence too: that keeps both sides in time.
const TAP = `registerProcessor("tap", class extends AudioWorkletProcessor {
  constructor() { super(); this.out = new Float32Array(4096); this.at = 0; }
  process([input]) {
    const size = input[0] ? input[0].length : 128;
    for (let i = 0; i < size; i++) {
      let sum = 0;
      for (const channel of input) sum += channel[i];
      this.out[this.at++] = input.length ? sum / input.length : 0;
      if (this.at === this.out.length) { this.port.postMessage(this.out, [this.out.buffer]); this.out = new Float32Array(4096); this.at = 0; }
    }
    return true;
  }
});`;

export type OpenSound = { pause: () => void; resume: () => void; close: () => void; /** How much was recorded, without pauses. */ ms: () => number };
type Options = {
  call: boolean;
  /** Where to go on counting, for a recording that was interrupted. */
  fromMs: number;
  onPiece: (track: Track, piece: Piece) => void;
  onLevel: (track: Track, level: number) => void;
  /** The call was closed or is no longer shared. */
  onCallEnd: () => void;
};

async function openCall(): Promise<MediaStream> {
  // The picture is never used, but a browser only gives the sound together with one.
  const options = { video: { width: 320, height: 180, frameRate: 1 }, audio: { suppressLocalAudioPlayback: false }, systemAudio: "include", surfaceSwitching: "exclude", selfBrowserSurface: "exclude" } as DisplayMediaStreamOptions;
  const stream = await navigator.mediaDevices.getDisplayMedia(options).catch(() => { throw new SoundError("call_refused"); });
  if (stream.getAudioTracks().length) return stream;
  stream.getTracks().forEach((track) => track.stop());
  throw new SoundError("call_silent");
}
async function openMicrophone(call: boolean): Promise<MediaStream> {
  // In a room everyone should be heard, also those far away; the browser's cleaning would take them out.
  const audio = call ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true } : { echoCancellation: false, noiseSuppression: false, autoGainControl: true };
  return navigator.mediaDevices.getUserMedia({ audio }).catch((error: unknown) => {
    const name = error instanceof DOMException ? error.name : "";
    throw new SoundError(name === "NotFoundError" || name === "OverconstrainedError" ? "no_mic" : "mic_refused");
  });
}

export async function openSound(options: Options): Promise<OpenSound> {
  if (!window.isSecureContext) throw new SoundError("insecure");
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined" || (options.call && !canHearCalls())) throw new SoundError("unsupported");
  const streams: MediaStream[] = [];
  const stop = () => streams.forEach((stream) => stream.getTracks().forEach((track) => track.stop()));
  try {
    // The call first: the browser only asks for it right after a click.
    const sides: [Track, MediaStream][] = [];
    if (options.call) { const call = await openCall(); streams.push(call); sides.push(["them", call]); }
    const microphone = await openMicrophone(options.call);
    streams.push(microphone);
    sides.push([options.call ? "me" : "room", microphone]);

    const context = new AudioContext();
    await context.resume();
    const code = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
    await context.audioWorklet.addModule(code).finally(() => URL.revokeObjectURL(code));
    const mute = context.createGain();
    mute.gain.value = 0;
    mute.connect(context.destination);
    const cutters = sides.map(([track, stream]) => {
      const cutter = new Cutter((piece) => options.onPiece(track, piece));
      if (options.fromMs) cutter.skip(options.fromMs);
      const resample = createResampler(context.sampleRate);
      const tap = new AudioWorkletNode(context, "tap");
      tap.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
        let sum = 0;
        for (const value of data) sum += value * value;
        options.onLevel(track, Math.sqrt(sum / data.length));
        cutter.add(resample(data));
      };
      context.createMediaStreamSource(new MediaStream(stream.getAudioTracks())).connect(tap).connect(mute);
      return cutter;
    });
    if (options.call) streams[0]!.getTracks().forEach((track) => track.addEventListener("ended", options.onCallEnd));
    const began = context.currentTime;
    return {
      pause: () => { void context.suspend(); cutters.forEach((cutter) => cutter.end()); },
      resume: () => void context.resume(),
      close: () => { cutters.forEach((cutter) => cutter.end()); stop(); void context.close(); },
      ms: () => options.fromMs + Math.round((context.currentTime - began) * 1_000),
    };
  } catch (error) {
    stop();
    throw error instanceof SoundError ? error : new SoundError("unsupported");
  }
}

/** The stretches of talking in a recording made elsewhere. Returns its length in seconds. */
export async function cutFile(file: File, onPiece: (piece: Piece) => void): Promise<number> {
  let sound: AudioBuffer;
  try {
    sound = await new OfflineAudioContext(1, 16_000, 16_000).decodeAudioData(await file.arrayBuffer());
  } catch {
    throw new SoundError("file");
  }
  const channels = Array.from({ length: sound.numberOfChannels }, (_, i) => sound.getChannelData(i));
  const cutter = new Cutter(onPiece);
  const BLOCK = 16_000 * 10;
  for (let at = 0; at < sound.length; at += BLOCK) {
    const block = new Float32Array(Math.min(BLOCK, sound.length - at));
    for (const channel of channels) for (let i = 0; i < block.length; i++) block[i]! += channel[at + i]! / channels.length;
    cutter.add(block);
    // Lets the page breathe between blocks.
    if (at % (BLOCK * 30) === 0) await new Promise((resolve) => setTimeout(resolve));
  }
  cutter.end();
  return sound.duration;
}
