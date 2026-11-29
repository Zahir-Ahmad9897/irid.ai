import { build } from 'vite';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../', import.meta.url));
process.chdir(frontend);
await build({
  root: frontend,
  base: '/foundation-qa/',
  build: {
    outDir: 'dist/foundation-qa',
    emptyOutDir: true,
    rollupOptions: { input: fileURLToPath(new URL('./foundations.html', import.meta.url)) },
  },
});
