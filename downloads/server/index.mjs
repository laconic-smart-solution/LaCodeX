// Starts the downloads server. Settings come from the environment or a .env file next to package.json.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const base = path.join(here, '..');
try {
  process.loadEnvFile(path.join(base, '.env'));
} catch {
  // No .env file: the environment must hold the settings.
}

const env = process.env;
const { server, store } = createApp({
  token: env.UPLOAD_TOKEN ?? '',
  dataDir: path.resolve(base, env.DATA_DIR ?? 'data'),
  maxBytes: Number(env.MAX_UPLOAD_MB ?? 600) * 1024 * 1024,
  keepBuilds: Number(env.KEEP_BUILDS ?? 5),
  webDir: path.join(base, 'dist'),
});
await store.sweepTemp();
const port = Number(env.DOWNLOADS_PORT ?? 4520);
server.listen(port, env.BIND ?? '127.0.0.1', () => console.log(`Downloads server on port ${port}`));
