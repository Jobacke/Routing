import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base './' works both on Custom Domain (routing.vjbackhaus.de) and Same-Origin subfolder (freizeit.vjbackhaus.de/routing/)
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'docs',
    sourcemap: false,
  },
});
