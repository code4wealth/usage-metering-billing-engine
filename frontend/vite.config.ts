import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'UME_');
  const proxy = {
    '/api/': {
      target: env.UME_API_TARGET || 'http://127.0.0.1:8000',
      changeOrigin: true,
      rewrite: (path: string) => path.slice('/api'.length),
    },
  };
  return {
    plugins: [tailwindcss()], server: { proxy, allowedHosts: ['.e2b.app'] }, preview: { proxy, allowedHosts: ['.e2b.app'] },
    // This bundle only runs in the browser; React Server Component directives do not apply.
    build: { rolldownOptions: { checks: { moduleLevelDirective: false } } },
  };
});
