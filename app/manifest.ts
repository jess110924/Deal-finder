import type { MetadataRoute } from "next";

// Lets /live be added to a phone's home screen, which iOS requires for alerts.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Live deals",
    short_name: "Live deals",
    start_url: "/live",
    display: "standalone",
    background_color: "#0d0d0d",
    theme_color: "#0d0d0d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  };
}
