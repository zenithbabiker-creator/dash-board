import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createProxyRouter } from './server/proxy.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '64kb' }));

// Security headers suitable for AI Studio preview iframe
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

const proxyRouter = createProxyRouter(() => ({
  centralApiBaseUrl: process.env.CENTRAL_API_BASE_URL,
  timeoutMs: Number(process.env.CENTRAL_API_TIMEOUT_MS) || 10_000,
  allowInsecureLocalhost: process.env.CENTRAL_API_ALLOW_INSECURE_LOCALHOST === 'true',
  sessionTtlMs: 8 * 60 * 60 * 1000,
}));

app.use('/api/proxy', proxyRouter);

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AgriTrack Admin Dashboard server listening on port ${PORT}`);
  });
}

startServer();
