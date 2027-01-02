/** What the app says aloud, with the voice the computer already has. Nothing of it goes through our server. */
export const plain = (text: string) => text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/https?:\/\/\S+/g, "a link").replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim();
let stopNow: (() => void) | null = null;

export const isSpeaking = () => stopNow !== null;
/** Stops whatever is being said. Somebody who starts to talk is never talked over. */
export function hush(): void {
  if (typeof window !== "undefined" && "speechSynthesis" in window) speechSynthesis.cancel();
  stopNow?.();
}

/**
 * Says it, and is done when it has been said: true, or false when it was cut
 * short. Some browsers never report the end, and some have no voice at all, so
 * it does not wait longer than the words can take.
 */
export function say(text: string, limit = 1500): Promise<boolean> {
  hush();
  const words = plain(text).slice(0, limit);
  if (!words || typeof window === "undefined" || !("speechSynthesis" in window)) return Promise.resolve(true);
  return new Promise((resolve) => {
    // Long texts in pieces: one of over about fifteen seconds stops half way in some browsers.
    const pieces = words.match(/.{1,180}(?:[.!?,;:]\s|\s|$)/g) ?? [words];
    let over = false;
    const end = (whole: boolean) => {
      if (over) return;
      over = true;
      clearTimeout(silent);
      clearTimeout(late);
      if (stopNow === cut) stopNow = null;
      resolve(whole);
    };
    const cut = () => end(false);
    const silent = setTimeout(() => end(true), 2500);
    const late = setTimeout(() => { speechSynthesis.cancel(); end(true); }, 5000 + words.length * 110);
    stopNow = cut;
    pieces.forEach((piece, at) => {
      const spoken = new SpeechSynthesisUtterance(piece);
      spoken.lang = navigator.language || "en";
      spoken.rate = 1.05;
      spoken.onstart = () => clearTimeout(silent);
      if (at === pieces.length - 1) spoken.onend = () => end(true);
      spoken.onerror = () => end(!stopNow);
      speechSynthesis.speak(spoken);
    });
  });
}

let sounds: AudioContext | null = null;
/** Two soft notes: now it listens (rising), or it has understood (falling). */
export function chime(kind: "listen" | "heard"): void {
  try {
    sounds ??= new AudioContext();
    void sounds.resume();
    const at = sounds.currentTime + 0.01;
    for (const [index, pitch] of (kind === "listen" ? [520, 700] : [700, 520]).entries()) {
      const note = sounds.createOscillator();
      const volume = sounds.createGain();
      note.frequency.value = pitch;
      volume.gain.setValueAtTime(0, at + index * 0.08);
      volume.gain.linearRampToValueAtTime(0.06, at + index * 0.08 + 0.02);
      volume.gain.linearRampToValueAtTime(0, at + index * 0.08 + 0.12);
      note.connect(volume).connect(sounds.destination);
      note.start(at + index * 0.08);
      note.stop(at + index * 0.08 + 0.14);
    }
  } catch { /* no sound is no problem */ }
}
