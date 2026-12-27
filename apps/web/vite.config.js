import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const API = process.env.API_URL || 'http://localhost:3001';

export default defineConfig({
  plugins: [react()],
  // Two copies of Yjs on one page would break the CRDT.
  resolve: { dedupe: ['yjs', 'react', 'react-dom'] },
  server: {
    port: 5173,
    proxy: { '/api': API, '/yjs': { target: API, ws: true } },
  },
});
