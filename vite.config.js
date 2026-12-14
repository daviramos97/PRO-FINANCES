import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiPort = process.env.PORT || 4006;
const apiTarget = `http://127.0.0.1:${apiPort}`;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    port: 4005,
    strictPort: true,
    proxy: {
      '/api': apiTarget,
      '/saude': apiTarget,
      '/sistema': apiTarget,
    },
  },
});
