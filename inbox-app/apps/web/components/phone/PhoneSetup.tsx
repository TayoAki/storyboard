"use client";

import { useEffect } from "react";
import { keepInstallPrompt, type InstallPrompt } from "./browser";

/** In every screen of the app: registers the service worker, and keeps the browser's offer to install until somebody asks for it. */
export function PhoneSetup() {
  useEffect(() => {
    const offer = (event: Event) => {
      event.preventDefault();
      keepInstallPrompt(event as InstallPrompt);
    };
    const done = () => keepInstallPrompt(null);
    window.addEventListener("beforeinstallprompt", offer);
    window.addEventListener("appinstalled", done);
    // Without it the app works the same, only not offline and without notifications.
    navigator.serviceWorker?.register("/sw.js").catch(() => {});
    return () => {
      window.removeEventListener("beforeinstallprompt", offer);
      window.removeEventListener("appinstalled", done);
    };
  }, []);
  return null;
}
