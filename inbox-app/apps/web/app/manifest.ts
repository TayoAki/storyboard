import type { MetadataRoute } from "next";

/** What a phone or computer needs to add the app to its home screen. Its address is in INSTALL_FILES (lib/auth/policy.ts). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/", name: "Inbox app", short_name: "Inbox", description: "Your inbox, sorted and answered with you",
    start_url: "/", scope: "/", display: "standalone", background_color: "#f7f5f0", theme_color: "#f7f5f0",
    icons: [
      { src: "/icons/app-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/app-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/app-mask-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Held down on the home screen, the icon offers these.
    shortcuts: [
      { name: "Write an email", url: "/mail/compose" },
      { name: "Inbox", url: "/mail" },
      { name: "Ask the assistant", url: "/assistant" },
      { name: "Review queue", url: "/review" },
    ],
  };
}
