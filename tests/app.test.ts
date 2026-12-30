/**
 * Tests for server/app.ts — the Express app shared by the real server and
 * the test harness.
 *
 * None of this was reachable before the app was extracted from
 * server/index.ts: that module calls start() at import time, so importing it
 * to get at isLocalOrigin or the CORS layer would have booted a real server
 * against the on-disk database.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'http';
import { type AddressInfo } from 'net';
import { isLocalOrigin, isLoopbackRequest, createApp } from '../server/app.ts';

describe('isLocalOrigin', () => {
  it('accepts loopback origins', () => {
    assert.equal(isLocalOrigin('http://localhost:5173', undefined), true);
    assert.equal(isLocalOrigin('http://127.0.0.1:4000', undefined), true);
    assert.equal(isLocalOrigin('http://[::1]:4000', undefined), true);
  });

  it('accepts the same origin as the request Host', () => {
    // The vite dev proxy rewrites Host, so this is the case that a plain
    // same-origin check would miss - covered by the RFC1918 rule below too.
    assert.equal(isLocalOrigin('http://koolenex:4000', 'koolenex:4000'), true);
    assert.equal(isLocalOrigin('http://koolenex:4000', 'other:4000'), false);
  });

  it('accepts RFC1918 and link-local addresses', () => {
    assert.equal(isLocalOrigin('http://10.0.0.4', undefined), true);
    assert.equal(isLocalOrigin('http://192.168.1.20:5173', undefined), true);
    assert.equal(isLocalOrigin('http://172.16.0.1', undefined), true);
    assert.equal(isLocalOrigin('http://172.31.255.254', undefined), true);
    assert.equal(isLocalOrigin('http://169.254.10.1', undefined), true);
    assert.equal(isLocalOrigin('http://[fd00::1]', undefined), true);
    assert.equal(isLocalOrigin('http://[fe80::1]', undefined), true);
  });

  it('accepts mDNS .local names', () => {
    assert.equal(isLocalOrigin('http://pi.local:4000', undefined), true);
    assert.equal(isLocalOrigin('http://PI.LOCAL:4000', undefined), true);
  });

  it('rejects public origins and 172.x outside the private range', () => {
    assert.equal(isLocalOrigin('https://evil.example', undefined), false);
    assert.equal(isLocalOrigin('http://8.8.8.8', undefined), false);
    assert.equal(isLocalOrigin('http://172.15.0.1', undefined), false);
    assert.equal(isLocalOrigin('http://172.32.0.1', undefined), false);
    assert.equal(
      isLocalOrigin('http://localhost.evil.example', undefined),
      false,
    );
  });

  it('rejects unparseable origins', () => {
    assert.equal(isLocalOrigin('not a url', undefined), false);
    assert.equal(isLocalOrigin('', undefined), false);
  });
});

describe('createApp CORS layer', () => {
  let server: Server;
  let baseUrl: string;

  before(async () => {
    const db = await import('../server/db.ts');
    await db.init({ inMemory: true });
    const { app } = await createApp({ cors: 'local' });
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        baseUrl = `http://localhost:${(server.address() as AddressInfo).port}/api`;
        resolve();
      });
    });
  });

  after(() => {
    server?.close();
  });

  it('allows a request with no Origin', async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
  });

  it('allows a LAN Origin', async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'http://192.168.1.20:5173' },
    });
    assert.equal(res.status, 200);
  });

  it('rejects a public Origin through the shared error middleware', async () => {
    const res = await fetch(`${baseUrl}/health`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'CORS not allowed' });
  });
});

describe('local-only viewer protection', () => {
  it('does not trust Internet hostnames that resemble private IPs', () => {
    for (const host of [
      '10.evil.example',
      '192.168.evil.example',
      'fd-domain.example',
      'fe80-domain.example',
    ]) {
      assert.equal(isLocalOrigin('http://' + host, undefined), false, host);
    }
    assert.equal(isLocalOrigin('ftp://localhost', undefined), false);
  });

  it('accepts only loopback Host and same origin', () => {
    assert.equal(
      isLoopbackRequest('localhost:4000', 'http://localhost:4000'),
      true,
    );
    assert.equal(isLoopbackRequest('127.0.0.1:4000', undefined), true);
    assert.equal(
      isLoopbackRequest('localhost:4000', 'http://localhost:5173'),
      false,
    );
    assert.equal(isLoopbackRequest('localhost:4000', 'null'), false);
    assert.equal(
      isLoopbackRequest('evil.example:4000', 'http://evil.example:4000'),
      false,
    );
  });

  it('rejects cross-origin HTTP and returns proper API 404 / JSON errors', async () => {
    const { app } = await createApp({ localOnly: true });
    const server = await new Promise<Server>((resolve) => {
      const bound = app.listen(0, '127.0.0.1', () => resolve(bound));
    });
    try {
      const origin =
        'http://127.0.0.1:' + (server.address() as AddressInfo).port;
      const base = origin + '/api';
      assert.equal((await fetch(base + '/health')).status, 200);
      assert.equal(
        (await fetch(base + '/health', { headers: { Origin: origin } })).status,
        200,
      );
      assert.equal(
        (
          await fetch(base + '/health', {
            headers: { Origin: 'http://localhost:5173' },
          })
        ).status,
        403,
      );
      assert.equal(
        (
          await fetch(base + '/health', {
            headers: { 'Sec-Fetch-Site': 'cross-site' },
          })
        ).status,
        403,
      );
      const missing = await fetch(base + '/missing');
      assert.equal(missing.status, 404);
      assert.deepEqual(await missing.json(), { error: 'Not found' });
      const malformed = await fetch(base + '/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{',
      });
      assert.equal(malformed.status, 400);
      assert.equal(typeof (await malformed.json()).error, 'string');
    } finally {
      server.close();
    }
  });
});
