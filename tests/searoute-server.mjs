import { createServer } from 'vite';

const server = await createServer({
  cacheDir: 'node_modules/.vite-searoute',
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5185, strictPort: true },
});
await server.listen();
server.printUrls();
