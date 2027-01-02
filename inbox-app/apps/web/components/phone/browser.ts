"use client";

/** What the browser offers for installing the app and for notifications. Everything here runs in the browser only. */
export type InstallPrompt = Event & { prompt(): Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
export const INSTALL_READY = "app-install-ready";
let offered: InstallPrompt | null = null;
export const installPrompt = () => offered;
export function keepInstallPrompt(event: InstallPrompt | null) {
  offered = event;
  window.dispatchEvent(new Event(INSTALL_READY));
}

export const isInstalled = () => matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
/** An iPad calls itself a Mac; the touch screen gives it away. */
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
export const canNotify = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function thisSubscription(): Promise<PushSubscription | null> {
  if (!canNotify()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}
/** Asks the person, then the browser. Throws when the browser cannot. */
export async function subscribe(publicKey: string): Promise<PushSubscription | "refused"> {
  if ((await Notification.requestPermission()) !== "granted") return "refused";
  const registration = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const old = await registration.pushManager.getSubscription();
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, "+").replace(/_/g, "/")), (letter) => letter.charCodeAt(0));
  // One made for another key never arrives.
  if (old && !sameBytes(old.options.applicationServerKey, key)) await old.unsubscribe();
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}
const sameBytes = (a: ArrayBuffer | null, b: Uint8Array) => a !== null && a.byteLength === b.length && new Uint8Array(a).every((byte, at) => byte === b[at]);

/** Before signing out: nothing more is shown here, even if the server cannot be reached. */
export async function forgetThisBrowser(): Promise<void> {
  const stop = thisSubscription().then((subscription) => subscription?.unsubscribe()).catch(() => undefined);
  await Promise.race([stop, new Promise((done) => setTimeout(done, 2000))]);
}
