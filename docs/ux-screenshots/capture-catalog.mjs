// Real isolated API + actual browser against repository product fixtures.
// There is no registered KNX bus manager, no live database or networked
// hardware. Only the screenshot harness' known status/project routes are mocked.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import http from 'node:http';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const root = path.resolve(process.argv[2] || path.join(repo, 'client/dist'));
const dest = path.resolve(process.argv[3] || here);
assert.ok(fs.existsSync(path.join(root, 'index.html')), 'Build client first');
fs.mkdirSync(dest, { recursive: true });
const chromePath =
  process.env.CHROME_PATH ||
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : 'google-chrome');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koolenex-catalog-browser-'));
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'koolenex-catalog-api-'));
const savedCwd = process.cwd();
fs.mkdirSync(path.join(work, 'client'));
fs.symlinkSync(root, path.join(work, 'client/dist'), 'dir');
process.chdir(work);
const db = await import(pathToFileURL(path.join(repo, 'server/db.ts')).href);
await db.init({ inMemory: true });
const { createApp } = await import(
  pathToFileURL(path.join(repo, 'server/app.ts')).href
);
const { app } = await createApp({
  cors: 'none',
  localOnly: true,
  serveClient: true,
});
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://127.0.0.1').pathname;
  if (p === '/api/bus/status' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(
      JSON.stringify({ connected: false, hasLib: false, host: null }),
    );
  }
  if (p === '/api/bus/project' && req.method === 'POST') {
    req.resume();
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end('{"ok":true}');
  }
  // Never dispatch any bus request (including status probes) to real routes.
  if (p.startsWith('/api/bus/') || p === '/ws') {
    res.writeHead(403);
    return res.end();
  }
  return app(req, res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + server.address().port;
const r = await fetch(origin + '/api/projects', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'Catalog fixture demo' }),
});
assert.ok(r.ok);
const pid = (await r.json()).id;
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
  ws.addEventListener('message', (e) => {
    const v = JSON.parse(e.data);
    if (
      v.method === 'Network.responseReceived' &&
      v.params.response.status >= 400 &&
      v.params.response.url.startsWith(origin)
    )
      console.log(
        'HTTP',
        v.params.response.status,
        v.params.response.url.replace(origin, ''),
      );
    if (v.method === 'Runtime.consoleAPICalled' && v.params.type === 'error')
      console.log(
        'Browser console:',
        v.params.args.map((a) => a.description || a.value).join(' '),
      );
  });
  await send('Runtime.enable');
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
    console.log('Page on timeout:', await ev('document.body.innerText'));
    throw Error('Timeout: ' + expr);
  };
  const go = async (route) => {
    await send('Page.navigate', {
      url: origin + '/projects/' + pid + '/' + route,
    });
    await wait("document.body.innerText.includes('Catalog fixture demo')");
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

  await go('catalog');
  await wait(
    '!!document.querySelector(\'input[type=file][accept=".knxprod"]\')',
  );
  await send('DOM.enable');
  let dom = await send('DOM.getDocument');
  const field = await send('DOM.querySelector', {
    nodeId: dom.root.nodeId,
    selector: 'input[type=file][accept=".knxprod"]',
  });
  await send('DOM.setFileInputFiles', {
    nodeId: field.nodeId,
    files: [path.join(repo, 'tests/MDT_KP_SCN_01_Rain_Sensor_V11.knxprod')],
  });
  await wait("document.body.innerText.includes('products')");
  const catalog = await (
    await fetch(origin + '/api/projects/' + pid + '/catalog')
  ).json();
  assert.equal(catalog.items.length, 1);
  const item = catalog.items[0];
  await input('input[placeholder="Search products…"]', item.order_number);
  await wait(
    "[...document.querySelectorAll('span')].some(e=>e.textContent.trim()==='+ Add')",
  );
  await ev(
    "[...document.querySelectorAll('span')].find(e=>e.textContent.trim()==='+ Add').click()",
  );
  await wait(
    "document.body.innerText.includes('Application: M-0083_A-004F-11-8F33')",
  );
  assert.ok(
    await ev("document.body.innerText.includes('Catalog planning draft')"),
  );
  await capture('09-catalog-application.png');
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Add Device').click()",
  );
  await wait("!document.body.innerText.includes('Catalog planning draft')");
  const project = await (await fetch(origin + '/api/projects/' + pid)).json();
  assert.equal(project.devices.length, 1);
  assert.equal(project.devices[0].app_ref, item.app_ref);
  assert.equal(project.comObjects.length, 3);
  assert.ok(project.comObjects.every((o) => !o.ga_address));
  // SPA navigation, not a document reload: prove state got the new objects.
  await ev(
    "[...document.querySelectorAll('.ni')].find(e=>e.textContent.trim()==='Group Objects').click()",
  );
  await wait("document.querySelectorAll('tr[data-co-id]').length===3");
  await capture('10-catalog-default-objects.png');
  await go('device/' + project.devices[0].individual_address);
  await wait(
    "[...document.querySelectorAll('button')].some(e=>e.textContent.trim().toUpperCase()==='PARAMETERS')",
  );
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim().toUpperCase()==='PARAMETERS').click()",
  );
  await wait("document.body.innerText.includes('Startup timeout')");
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Edit').click()",
  );
  await wait(
    "[...document.querySelectorAll('select')].some(s=>[...s.options].some(o=>o.textContent==='2 s'))",
  );
  await ev(
    `(()=>{const s=[...document.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.textContent==='2 s'));s.value='2';s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
  );
  await wait(
    "[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Save')",
  );
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='Save').click()",
  );
  await wait(
    "![...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Save')",
  );
  const model = await (
    await fetch(
      origin +
        '/api/projects/' +
        pid +
        '/devices/' +
        project.devices[0].id +
        '/param-model',
    )
  ).json();
  assert.equal(
    String(model.currentValues['M-0083_A-004F-11-8F33_P-2_R-2']),
    '2',
  );
  await capture('11-catalog-parameters.png');
  await go('device/' + project.devices[0].individual_address);
  await wait(
    "[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='PARAMETERS')",
  );
  await ev(
    "[...document.querySelectorAll('button')].find(e=>e.textContent.trim()==='PARAMETERS').click()",
  );
  await wait(
    "document.body.innerText.includes('Startup timeout') && document.body.innerText.includes('2 s')",
  );

  await go('programming');
  await wait("document.body.innerText.includes('Catalog draft')");
  assert.ok(
    await ev(
      "[...document.querySelectorAll('button[title]')].filter(e=>e.title.startsWith('Catalog draft')).length>=2 && [...document.querySelectorAll('button[title]')].filter(e=>e.title.startsWith('Catalog draft')).every(e=>e.disabled)",
    ),
  );
  console.log(
    'Catalog UI: actual file input, creation, immediate CO rows, parameter edit/save/reload, guarded programming verified',
  );
} finally {
  ws?.close();
  const closed = new Promise((resolve) => chrome.once('exit', resolve));
  chrome.kill('SIGTERM');
  await Promise.race([closed, delay(2500)]);
  server.closeAllConnections();
  server.close();
  process.chdir(savedCwd);
  fs.rmSync(work, { recursive: true, force: true });
  if (chrome.exitCode !== null || chrome.signalCode !== null)
    fs.rmSync(dir, {
      recursive: true,
      force: true,
      maxRetries: 12,
      retryDelay: 150,
    });
}
