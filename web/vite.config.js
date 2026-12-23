import process from 'node:process'
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.API_URL || 'http://localhost:4000';

export default defineConfig({
  plugins: [react()],
  base: process.env.CAP_BUILD ? './' : '/',
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': API,
      '/uploads': API,
      '/seed-images': API,
      '/socket.io': { target: API, ws: true },
    },
  },
  build: { chunkSizeWarningLimit: 1500 },
});
