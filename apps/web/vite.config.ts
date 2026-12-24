import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

const ORIGINS_CHECKED_IN_HOOKS_SERVER_INSTEAD = ["*"];

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      csrf: { trustedOrigins: ORIGINS_CHECKED_IN_HOOKS_SERVER_INSTEAD },
    }),
  ],
  ssr: { noExternal: ["@sivir-ui/svelte"] },
});
