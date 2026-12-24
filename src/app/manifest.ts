import type { MetadataRoute } from "next";

/** Makes Twiggy installable: its own icon, full screen, no app store. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Twiggy Genie",
    short_name: "Twiggy",
    description: "Ask for food in plain words. Every order is checked against your diet, allergies and budget.",
    id: "/",
    start_url: "/",
    display: "standalone",
    background_color: "#e4ebe8",
    theme_color: "#0f3029",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
