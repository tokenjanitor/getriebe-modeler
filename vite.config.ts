import { defineConfig } from 'vite';

const target = process.env.GETRIEBE_DEV_PROXY;
export default defineConfig({
  server: target ? { proxy: { '/api/v1': { target, changeOrigin: false } } } : undefined,
});
