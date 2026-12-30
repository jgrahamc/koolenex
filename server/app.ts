/**
 * Express app construction, shared by the real server (server/index.ts) and
 * the test harness (tests/helpers.ts) so both use the same error middleware.
 *
 * Routes are imported lazily: they capture the db module at import time, so
 * db.init() must complete before this is called.
 */
import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import { isIP } from 'node:net';
import { logger } from './log.ts';
import { ValidationError } from './validate.ts';
import type KnxBusManager from './knx-bus.ts';

// Koolenex is a self-hosted LAN tool: accept requests from localhost, the
// same origin as the server, RFC1918/link-local IPs, and *.local (mDNS).
// This covers direct access on :4000 as well as vite dev-server access on
// :5173, whose proxy rewrites Host to localhost:4000 (changeOrigin: true),
// which would otherwise defeat a plain same-origin check.
export function isLocalOrigin(
  origin: string,
  host: string | undefined,
): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch (_) {
    return false;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  )
    return false;
  if (host && url.host === host) return true;
  const h = url.hostname.toLowerCase();
  // URL.hostname keeps brackets on an IPv6 literal ('[::1]'); the fc00::/
  // fe80:: patterns below allow for that too.
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]')
    return true;
  const ipVersion = isIP(h.replace(/^\[|\]$/g, ''));
  if (ipVersion === 4) {
    if (/^10\./.test(h)) return true;
    if (/^192\.168\./.test(h)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
    if (/^169\.254\./.test(h)) return true;
  }
  if (ipVersion === 6) {
    if (/^\[?f[cd]/i.test(h)) return true;
    if (/^\[?fe[89ab]/i.test(h)) return true;
  }
  if (/\.local$/i.test(h)) return true; // mDNS
  return false;
}

// The local launcher is intentionally not a LAN service. Validate Host as
// well as Origin to prevent an arbitrary browser site/DNS rebinding from
// reaching the project API on loopback.
export function isLoopbackRequest(
  host: string | undefined,
  origin: string | undefined,
): boolean {
  if (!host || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host))
    return false;
  if (!origin) return true;
  try {
    const expected = new URL('http://' + host);
    return origin === expected.origin;
  } catch {
    return false;
  }
}

export interface CreateAppOptions {
  localOnly?: boolean;
  /**
   * 'local' (default) applies the LAN-origin allowlist above, 'open' allows
   * any origin (the --cors-open flag), 'none' installs no CORS middleware -
   * tests drive the app over loopback and never send an Origin header.
   */
  cors?: 'local' | 'open' | 'none';
  /** Serve client/dist with an SPA fallback, if that directory exists. */
  serveClient?: boolean;
  /** Bus manager to hand the routes; omitted in tests that never touch it. */
  bus?: KnxBusManager;
}

export interface CreatedApp {
  app: express.Express;
  routes: Awaited<typeof import('./routes/index.ts')>['router'];
}

export async function createApp(
  opts: CreateAppOptions = {},
): Promise<CreatedApp> {
  const {
    cors: corsMode = 'local',
    serveClient = false,
    bus,
    localOnly = false,
  } = opts;

  const { router: routes } = await import('./routes/index.ts');
  if (bus) routes.setBus(bus);

  const app = express();

  if (localOnly) {
    app.use((req, res, next) => {
      if (
        !isLoopbackRequest(req.header('Host'), req.header('Origin')) ||
        req.header('Sec-Fetch-Site') === 'cross-site'
      ) {
        res.status(403).json({ error: 'Local access only' });
        return;
      }
      next();
    });
  } else if (corsMode === 'open') {
    app.use(cors({ origin: '*' }));
    logger.warn('api', 'CORS open to all origins (--cors-open)');
  } else if (corsMode === 'local') {
    app.use(
      cors((req, callback) => {
        const origin = req.header('Origin');
        // Allow requests with no origin (same-origin, curl, etc.)
        if (!origin) return callback(null, { origin: true });
        if (isLocalOrigin(origin, req.header('Host')))
          return callback(null, { origin: true });
        callback(Object.assign(new Error('CORS not allowed'), { status: 403 }));
      }),
    );
  }

  app.use(express.json());
  app.use('/api', routes);
  // Unknown API paths must not be mistaken for successful SPA navigation.
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // Error handling middleware — catch unhandled route errors
  app.use(
    (
      err: Error,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      if (err instanceof ValidationError) {
        res.status(400).json({ error: err.errors.join('; ') });
        return;
      }
      const status = (err as Error & { status?: number }).status;
      if (typeof status === 'number' && status >= 400 && status < 500) {
        res.status(status).json({ error: err.message || 'Invalid request' });
        return;
      }
      logger.error('api', 'Unhandled error', { error: err.message });
      res.status(500).json({ error: err.message || 'Internal server error' });
    },
  );

  // Serve built frontend
  if (serveClient) {
    const frontendDist = path.join(process.cwd(), 'client', 'dist');
    if (fs.existsSync(frontendDist)) {
      app.use(express.static(frontendDist));
      app.get('*path', (_req, res) =>
        res.sendFile(path.join(frontendDist, 'index.html')),
      );
    }
  }

  return { app, routes };
}
