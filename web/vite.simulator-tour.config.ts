import { resolve } from 'node:path';
import { defineConfig, mergeConfig } from 'vite';
import application from './vite.config.ts';

// The iOS simulator screen tour (CI only, see simulator-tour/README.md): the
// real app on the recorded demo Space, written to `dist` for `cap sync ios`.
export default mergeConfig(
  application,
  defineConfig({
    root: resolve(import.meta.dirname, 'simulator-tour'),
    publicDir: resolve(import.meta.dirname, 'public'),
    build: {
      outDir: resolve(import.meta.dirname, 'dist'),
      emptyOutDir: true,
    },
  }),
);
