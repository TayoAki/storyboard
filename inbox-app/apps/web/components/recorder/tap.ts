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

/** Makes the "tap" known to this context: an AudioWorkletNode that hands over what passes through it. */
export async function loadTap(context: AudioContext): Promise<void> {
  const code = URL.createObjectURL(new Blob([TAP], { type: "text/javascript" }));
  await context.audioWorklet.addModule(code).finally(() => URL.revokeObjectURL(code));
}
