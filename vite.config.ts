import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    svelte(),
    VitePWA({
      // A deploy reaches installed copies on their next launch
      registerType: "autoUpdate",
      manifest: {
        name: "NetHack Sokoban",
        short_name: "Sokoban",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#14161a",
        theme_color: "#14161a",
        icons: [
          { src: "pwa-192x192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa-512x512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "maskable-512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,txt}"],
      },
    }),
  ],
  // Relative asset paths work under any GitHub Pages repository path
  base: "./",
});
