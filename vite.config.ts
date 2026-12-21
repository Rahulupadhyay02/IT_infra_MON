import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Keep Vite's default restrictions and protect local monitoring configuration.
    fs: {
      deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/runtime.env', '**/hosts.json',
        '**/var/**', '**/*.sqlite3*', '**/*.dump', '**/*firebase-adminsdk*.json'],
    },
    proxy: { '/api/v1/': { target: 'http://127.0.0.1:8000', ws: true } },
    port: 3000,
    strictPort: true,
    host: '127.0.0.1'
  }
});
