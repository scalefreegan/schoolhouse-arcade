import { fileURLToPath } from "node:url";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
// The API is Vite `apply:"serve"` middleware on the dev server — there is no
// separate backend. See server/api.ts.
import { apiPlugins } from "./server/api.ts";
import { tailnetHosts } from "./server/tailnet.ts";

/** The checkout's root: its .env.local holds DATABASE_URL and the sign-in's public values. */
const ROOT = fileURLToPath(new URL("..", import.meta.url));

export default defineConfig(({ mode }) => {
  // Sign-in (server/auth.ts) is on when the server knows the Supabase
  // project's URL, VITE_ARCADE_SUPABASE_URL: from the shell, or the same
  // .env.local the browser build reads its VITE_ values from (envDir below).
  const url = loadEnv(mode, ROOT, "VITE_ARCADE_").VITE_ARCADE_SUPABASE_URL;
  if (url && !process.env.VITE_ARCADE_SUPABASE_URL) process.env.VITE_ARCADE_SUPABASE_URL = url;

  return {
    // One .env.local for the whole checkout, at its root. Only VITE_ values reach the browser.
    envDir: ROOT,
    plugins: [react(), tailwindcss(), apiPlugins()],
    server: {
      // Listening on the home network is the point: the game is played on a
      // tablet, the Mac keeps the scores. ARCADE_LOCAL_ONLY=1 keeps it to this
      // machine (a café, a hotel). server/origin.ts decides who may call the API.
      host: process.env.ARCADE_LOCAL_ONLY ? "localhost" : true,
      // Vite's own host check admits localhost and bare IP addresses; this
      // adds the Mac's Bonjour name (my-mac.local), and its Tailscale name
      // when ARCADE_TAILNET_HOST gives one (server/tailnet.ts).
      allowedHosts: [".local", ...tailnetHosts()],
      // Fixed port so the tablet's bookmark and the Mac app have one URL;
      // strict so a second instance fails loudly instead of serving a twin on
      // the next port. 38900 = Schoolhouse Arcade; Lean Into It is 38800, Fret
      // Not 38600, jev-ants 38500, Lingo Dojo 38400, Atlas 38300, Wine Guide
      // 38200 and Basecamp 38100.
      port: 38900,
      strictPort: true,
      // Polling watcher: macOS FSEvents delivery is unreliable on this machine,
      // which silently kills HMR.
      watch: { usePolling: true, interval: 300 },
    },
  };
});
