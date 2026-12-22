import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Base '/' works seamlessly with GitHub Pages + Custom Domain (CNAME)
export default defineConfig({
  plugins: [react()],
  base: '/',
  build: {
    outDir: 'docs',
    sourcemap: false,
  },
});
