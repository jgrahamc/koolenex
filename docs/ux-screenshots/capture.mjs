import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { data } from './fixture.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(
  process.argv[2] || path.join(here, '../../client/dist'),
);
const dest = path.resolve(process.argv[3] || here);
assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Build client first');
fs.mkdirSync(dest, { recursive: true });
const chromePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');
const dir = fs.mkdtempSync(
  path.join(os.tmpdir(), 'koolenex-docshots-browser-'),
);
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = new Map([
  [
    '/api/projects',
    [
      {
        ...data.project,
        device_count: data.devices.length,
        ga_count: data.gas.length,
      },
    ],
  ],
  ['/api/projects/1', data],
  ['/api/projects/1/telegrams', []],
  ['/api/bus/status', { connected: false, hasLib: false, host: null }],
  ['/api/settings', {}],
  ['/api/dpt-info', {}],
  ['/api/space-usages', []],
  ['/api/medium-types', {}],
  ['/api/mask-versions', {}],
  ['/api/translations', { languages: [], translations: {} }],
]);
const json = (res, value, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(value));
};
const mime = {
  '.html': 'text/html',
  '.js': 'application/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/api/bus/project' && req.method === 'POST') {
    req.resume();
    return json(res, { ok: true });
  }
  if (req.method !== 'GET')
    return json(res, { error: 'Read-only fictitious demo' }, 403);
  if (p.startsWith('/api/'))
    return json(res, mock.get(p) ?? {}, mock.has(p) ? 200 : 404);
  if (p === '/ws') return res.writeHead(404).end();
  const relative =
    p.startsWith('/assets/') || p === '/icon.svg' ? p.slice(1) : 'index.html';
  const file = path.resolve(root, relative);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file))
    return res.writeHead(404).end();
  res.writeHead(200, {
    'Content-Type': mime[path.extname(file)] || 'application/octet-stream',
  });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const chrome = spawn(
  chromePath,
  [
    '--headless=new',
    '--disable-background-networking',
    '--no-first-run',
    '--disable-gpu',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
    '--remote-debugging-port=0',
    '--user-data-dir=' + dir,
    'about:blank',
  ],
  { stdio: 'ignore' },
);
let ws;
try {
  const file = path.join(dir, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await delay(100);
  const port = fs.readFileSync(file, 'utf8').split('\n')[0];
  const [page] = await (
    await fetch('http://127.0.0.1:' + port + '/json/list')
  ).json();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });
  let id = 0,
    pending = new Map();
  ws.addEventListener('message', (e) => {
    const x = JSON.parse(e.data);
    if (x.id && pending.has(x.id)) {
      let [res, rej] = pending.get(x.id);
      pending.delete(x.id);
      x.error ? rej(Error(x.error.message)) : res(x.result);
    }
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const n = ++id;
      pending.set(n, [res, rej]);
      ws.send(JSON.stringify({ id: n, method, params }));
    });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw Error(r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Network.enable');
  await send('Network.setBlockedURLs', {
    urls: [
      'https://*',
      'http://fonts.googleapis.com/*',
      'http://fonts.gstatic.com/*',
    ],
  });
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1600,
    height: 1000,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const wait = async (expr) => {
    for (let i = 0; i < 150; i++) {
      try {
        if (await ev(expr)) return;
      } catch {}
      await delay(100);
    }
    throw Error('Timeout: ' + expr);
  };
  const go = async (route) => {
    await send('Page.navigate', { url: origin + '/projects/1/' + route });
    await wait("document.body.innerText.includes('Koolenex UX demo')");
    await delay(200);
  };
  const capture = async (name) => {
    await delay(200);
    const r = await send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    });
    fs.writeFileSync(path.join(dest, name), Buffer.from(r.data, 'base64'));
    console.log('Captured', name);
  };
  const input = async (selector, value) => {
    await ev(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,${JSON.stringify(value)});e.dispatchEvent(new Event('input',{bubbles:true}));})()`,
    );
    await delay(200);
  };
  const click = async (selector) => {
    await ev(
      `document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:'center',inline:'nearest'})`,
    );
    await delay(200);
    const pos = await ev(
      `(()=>{const e=document.querySelector(${JSON.stringify(selector)}),r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
    );
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
    await send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      ...pos,
      button: 'left',
      clickCount: 1,
    });
    await send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      ...pos,
      button: 'left',
      clickCount: 1,
    });
    await delay(250);
  };

  await go('comobjects');
  await wait("document.querySelectorAll('tr[data-co-id]').length>30");
  await ev('document.querySelector(\'tr[data-co-id="1"]\').click()');
  await capture('01-binding-first.png');

  await ev(
    '(()=>{const h=document.querySelector(\'[data-device-address="1.1.10"]\'),a=h.parentElement.parentElement,r=document.querySelector(\'tr[data-co-id="13"]\');a.scrollTop+=r.getBoundingClientRect().top-a.getBoundingClientRect().top-135;})()',
  );
  await delay(250);
  await ev('document.querySelector(\'tr[data-co-id="21"]\').click()');
  assert.ok(
    await ev(
      '(()=>{const h=document.querySelector(\'[data-device-address="1.1.10"]\'),a=h.parentElement.parentElement;return a.scrollTop>100&&Math.abs(h.getBoundingClientRect().top-a.getBoundingClientRect().top)<2})()',
    ),
  );
  await capture('02-sticky-hardware.png');

  await go('ga/1/1/1');
  await wait("document.querySelectorAll('[data-linked-co-id]').length===4");
  const target = data.comObjects.find(
    (c) => c.device_id === 2 && c.object_number === 2,
  );
  assert.ok(target);
  const selector = '[data-linked-co-id="' + target.id + '"]';
  const pos = await ev(
    `(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`,
  );
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...pos });
  await capture('03-connection-object-targets.png');
  await click(selector);
  await wait(
    `document.querySelector('tr[data-co-id="${target.id}"]')?.dataset.highlighted==='true'`,
  );
  assert.ok(
    await ev(
      `!!document.querySelector('tr[data-co-id="${target.id}"] [data-focused-ga="1/1/1"]')`,
    ),
  );
  await capture('04-exact-object-jump.png');

  await send('Emulation.setDeviceMetricsOverride', {
    width: 1600,
    height: 650,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await go('gas');
  await wait(
    "[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Flat')",
  );
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Flat').click()",
  );
  await input('input[placeholder="Search GAs…"]', 'kazanhaz sw');
  await wait(
    "[...document.querySelectorAll('tr [data-pin]')].filter(e=>e.textContent.trim().startsWith('1/1/')).length===4",
  );
  await capture('05-ga-list-search.png');
  await input('input[placeholder="Search  ⌘K"]', 'kazanhaz sw');
  await wait("document.querySelectorAll('[data-search-type=ga]').length===4");
  await capture('06-global-search.png');

  await go('comobjects');
  await wait(
    '!!document.querySelector(\'input[placeholder="Search objects…"]\')',
  );
  await input('input[placeholder="Search objects…"]', 'sw kazánház');
  await ev(
    `(()=>{const sel=[...document.querySelectorAll('select')].find(e=>[...e.options].some(o=>o.value==="1.1.20"));sel.value="1.1.20";sel.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await wait("document.querySelectorAll('tr[data-co-id]').length===4");
  await capture('07-linked-ga-search.png');

  // Exercise the new filter in both layouts, including search intersection,
  // zero matches, restoration, and stored two-level group addresses.
  await go('gas');
  const button = (label) =>
    ev(
      `[...document.querySelectorAll('button')].find(e=>e.textContent.trim()===${JSON.stringify(label)}).click()`,
    );
  const visibleGAs = () =>
    ev(
      "[...document.querySelectorAll('tr [data-pin]')].map(e=>e.textContent.trim()).sort()",
    );
  const expectedOrphans = data.gas
    .filter((g) => g.devices.length === 0)
    .map((g) => g.address)
    .sort();
  const badgeLabel = 'Orphans (' + expectedOrphans.length + ')';
  const badgeSelector =
    'button[aria-pressed][title="Show group addresses with no linked group objects"]';
  await wait(`!!document.querySelector(${JSON.stringify(badgeSelector)})`);
  await button('Flat');
  assert.equal((await visibleGAs()).length, data.gas.length);
  await button(badgeLabel);
  assert.deepEqual(await visibleGAs(), expectedOrphans);
  assert.ok(
    await ev(
      `document.querySelector(${JSON.stringify(badgeSelector)}).getAttribute('aria-pressed')==='true'`,
    ),
  );
  await button('Tree');
  assert.deepEqual(await visibleGAs(), expectedOrphans);
  await capture('08-orphan-filter.png');
  await input('input[placeholder="Search GAs…"]', 'reserve kazánház');
  assert.deepEqual(await visibleGAs(), ['1/1/100']);
  await input('input[placeholder="Search GAs…"]', 'kazanhaz sw');
  assert.deepEqual(await visibleGAs(), []);
  assert.ok(
    await ev(
      "document.body.innerText.includes('No matching orphan group addresses')",
    ),
  );
  await button(badgeLabel);
  assert.equal((await visibleGAs()).length, 4);
  await input('input[placeholder="Search GAs…"]', '');
  await button('Flat');
  assert.equal((await visibleGAs()).length, data.gas.length);
  console.log(
    'Orphan filter: tree, flat, search, empty state and reset passed',
  );
} finally {
  ws?.close();
  const closed = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill('SIGTERM');
  await Promise.race([closed, delay(2500)]);
  server.closeAllConnections();
  server.close();
  if (chrome.exitCode !== null || chrome.signalCode !== null)
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 12,
      retryDelay: 150,
    });
}
