import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    tailwindcss(),
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      // hooks.server.ts runs the same origin check, with the paths that other servers post to exempt.
      csrf: { trustedOrigins: ['*'] },
    }),
  ],
  ssr: { noExternal: ['@sivir-ui/svelte'] },
});
