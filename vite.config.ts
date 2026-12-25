import adapter from '@sveltejs/adapter-vercel';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { mdsvex } from 'mdsvex';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { svelteTesting } from '@testing-library/svelte/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import devtoolsJson from 'vite-plugin-devtools-json';
import pkg from './package.json' with { type: 'json' };
import sveltePackage from './node_modules/svelte/package.json' with { type: 'json' };
import svelteKitPackage from './node_modules/@sveltejs/kit/package.json' with { type: 'json' };
import vitePackage from './node_modules/vite/package.json' with { type: 'json' };

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    server: {
      // Allow any tunnel/proxy host during local dev (ngrok, etc.)
      allowedHosts: true
    },
    plugins: [
      // mdsvex 1.x is a Vite plugin. It runs before sveltekit and registers .md itself.
      mdsvex({ extensions: ['.md'] }),
      sveltekit({
        preprocess: [vitePreprocess()],
        adapter: adapter(),
        prerender: {
          handleHttpError: ({ path, referrer, message }) => {
            // Cross-links in blog posts may reference future or unpublished posts.
            // Warn instead of throwing so the build doesn't fail.
            if (path.startsWith('/blog/')) {
              console.warn(`Prerender warning: ${message} (linked from ${referrer})`);

              return;
            }

            throw new Error(message);
          }
        }
      }),
      tailwindcss(),
      devtoolsJson(),
      paraglideVitePlugin({
        project: './project.inlang',
        outdir: './src/lib/paraglide',
        // The dev server does not bundle. With one file per message (the default) a page load
        // fetches ~1000 message files, which hits tunnel rate limits (ngrok) and slows reloads.
        // One file per locale in dev; production keeps the tree-shakable default.
        outputStructure: mode === 'development' ? 'locale-modules' : 'message-modules'
      })
    ],
    define: {
      __VAPID_PUBLIC_KEY__: JSON.stringify(env.PUBLIC_VAPID_KEY ?? ''),
      __NAME__: JSON.stringify(pkg.name),
      __DESCRIPTION__: JSON.stringify(pkg.description),
      __VERSION__: JSON.stringify(pkg.version),
      __GITHUBURL__: JSON.stringify(pkg.repository.url),
      __SVELTE_VERSION__: JSON.stringify(sveltePackage.version),
      __SVELTEKIT_VERSION__: JSON.stringify(svelteKitPackage.version),
      __VITE_VERSION__: JSON.stringify(vitePackage.version)
    },
    test: {
      projects: [
        {
          extends: './vite.config.ts',
          plugins: [svelteTesting()],
          test: {
            name: 'client',
            environment: 'jsdom',
            clearMocks: true,
            include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
            exclude: ['src/lib/server/**'],
            setupFiles: ['./vitest-setup-client.ts']
          }
        },
        {
          extends: './vite.config.ts',
          test: {
            name: 'server',
            environment: 'node',
            include: ['src/**/*.{test,spec}.{js,ts}'],
            exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
          }
        }
      ]
    }
  };
});
