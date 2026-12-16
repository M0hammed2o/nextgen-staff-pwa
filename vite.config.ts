import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8083,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "autoUpdate",
      includeAssets: ["logo.jpeg", "favicon.ico", "pwa-192.png", "pwa-512.png", "pwa-maskable-512.png"],
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,ico,png,jpg,jpeg,svg,woff2}"],
      },
      manifest: {
        id: "/",
        name: "NextGen POS",
        short_name: "NextGen POS",
        description: "NextGen POS: till, orders and kitchen for staff",
        theme_color: "#F7F7F5",
        background_color: "#F7F7F5",
        display: "standalone",
        // "any", not "portrait": an installed PWA follows the device. The
        // till has a dedicated landscape-terminal layout (src/lib/pos-layout.ts)
        // that a portrait lock made unreachable on an installed tablet/terminal,
        // and landscape phones are now covered by the mobile layout and by the
        // landscape cases in e2e-tests/tests/staff-mobile-viewport.spec.ts
        // (844x390, 915x412, 667x375). No staff workflow needs portrait.
        orientation: "any",
        start_url: "/",
        // PNG icons (192/512 + maskable) are what Chrome/Edge require for the
        // install prompt; the old single JPEG declared 512x512 was really
        // 1290x696, so installability checks could reject it.
        icons: [
          { src: "/pwa-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/pwa-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          { src: "/pwa-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
}));
