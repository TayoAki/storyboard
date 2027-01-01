/// <reference lib="webworker" />
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";

/** Turns speech into words on this computer. The model is fetched once from Hugging Face and then kept by the browser; no sound is sent anywhere. */
env.allowLocalModels = false;
const MODEL = "onnx-community/whisper-base";
let model: Promise<AutomaticSpeechRecognitionPipeline> | null = null;
let current = 0;

async function load(): Promise<AutomaticSpeechRecognitionPipeline> {
  const sizes = new Map<string, [number, number]>();
  let told = -1;
  const progress = (event: any) => {
    if (event.status !== "progress" || !event.total) return;
    sizes.set(event.file, [event.loaded, event.total]);
    const [done, all] = [...sizes.values()].reduce(([a, b], [c, d]) => [a + c, b + d], [0, 0]);
    const percent = Math.floor((done / all) * 100);
    if (percent !== told) self.postMessage({ id: current, loading: (told = percent) });
  };
  // Full precision for the encoder on a graphics card, eight bits on a processor: what the model's makers advise.
  const start = (device: "webgpu" | "wasm") => pipeline("automatic-speech-recognition", MODEL, { device, dtype: device === "webgpu" ? { encoder_model: "fp32", decoder_model_merged: "q4" } : "q8", progress_callback: progress }) as Promise<AutomaticSpeechRecognitionPipeline>;
  const card = await (navigator as any).gpu?.requestAdapter().catch(() => null);
  return card ? start("webgpu").catch(() => start("wasm")) : start("wasm");
}

self.onmessage = async ({ data }: MessageEvent<{ id: number; sound: Float32Array; language: string }>) => {
  current = data.id;
  try {
    const listen = await (model ??= load().catch(load)) /* a broken download is tried once more */;
    const heard = await listen(data.sound, { language: data.language || "en", task: "transcribe", chunk_length_s: 30 });
    self.postMessage({ id: data.id, text: (Array.isArray(heard) ? heard.map((part) => part.text).join(" ") : heard.text).trim() });
  } catch (error) {
    model = null;
    self.postMessage({ id: data.id, error: error instanceof Error ? error.message : "failed" });
  }
};
