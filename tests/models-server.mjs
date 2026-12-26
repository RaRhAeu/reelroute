import { createServer } from 'vite';

const server = await createServer({
  cacheDir: 'node_modules/.vite-models',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5181, strictPort: true },
});
await server.listen();
server.printUrls();
