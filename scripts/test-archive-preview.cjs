const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const appSource = fs.readFileSync(path.join(__dirname, '../assets/js/app.js'), 'utf8');
const styleSource = fs.readFileSync(path.join(__dirname, '../assets/css/style.css'), 'utf8');
const start = appSource.indexOf('async function previewFile(');
const end = appSource.indexOf('const documentLibraryRequests', start);
if (start < 0 || end < 0) throw new Error('Archive preview functions were not found.');

const fixture = `<!doctype html><html><head><style>${styleSource}</style></head><body>
<script>
const API = 'http://archive-test.local';
const Toast = { error: message => { window.toastError = message; }, warning() {} };
const Auth = {
  getToken: () => 'test-token',
  isStaff: () => true,
  fetch: async url => {
    window.entryCalls.push(url);
    return new Response(new Uint8Array([37, 80, 68, 70]), { status: 200 });
  }
};
const api = { get: async () => ({ data: [
  { entryId: 0, name: 'folder/Long archive report.pdf', size: 1024 },
  { entryId: 1, name: 'folder/chart.png', size: 512 }
] }) };
window.entryCalls = [];
const canAccessDocumentSecurity = () => true;
const documentFileNameForType = (_doc, filename) => filename;
const isArchiveDocumentFile = filename => /\\.(zip|rar)$/i.test(filename || '');
const isArchiveMimeType = () => false;
const documentMimeType = () => '';
const getDocumentFileExtension = filename => String(filename).toLowerCase().match(/\\.[a-z0-9]+$/)?.[0] || '';
const fmtSize = size => size + ' bytes';
const esc = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
${appSource.slice(start, end)}
</script></body></html>`;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(fixture);
});

async function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url), pending = new Map();
    let id = 0;
    ws.onmessage = event => {
      const response = JSON.parse(event.data);
      if (!response.id) return;
      const task = pending.get(response.id);
      pending.delete(response.id);
      response.error ? task.reject(Error(response.error.message)) : task.resolve(response.result);
    };
    ws.onerror = reject;
    ws.onopen = () => resolve({
      ws,
      call: (method, params = {}) => new Promise((resolveCall, rejectCall) => {
        const next = ++id;
        pending.set(next, { resolve: resolveCall, reject: rejectCall });
        ws.send(JSON.stringify({ id: next, method, params }));
      }),
    });
  });
}

async function evaluate(cdp, expression) {
  const result = await cdp.call('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}

async function main() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'lths-archive-preview-'));
  const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: 'ignore' });
  let cdp;
  try {
    let port;
    for (let i = 0; i < 100; i++) {
      try {
        port = Number(fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0]);
        break;
      } catch { await delay(100); }
    }
    if (!port) throw new Error('Edge did not start.');
    const tab = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })).json();
    cdp = await connect(tab.webSocketDebuggerUrl);
    await cdp.call('Page.enable');
    await cdp.call('Runtime.enable');
    await cdp.call('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await cdp.call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}` });
    for (let i = 0; i < 50; i++) {
      if (await evaluate(cdp, "typeof previewFile === 'function'")) break;
      await delay(100);
    }
    const fullscreen = await evaluate(cdp, `(async () => {
      await previewFile('test-document', 'bundle.zip', { canDownload: true });
      for (let i = 0; i < 50 && !document.querySelector('.archive-entry-name'); i++)
        await new Promise(resolve => setTimeout(resolve, 20));
      const modal = document.querySelector('#modal-pdf-preview .modal');
      return {
        fullWidth: Math.abs(modal.getBoundingClientRect().width - innerWidth) < 24,
        fullHeight: Math.abs(modal.getBoundingClientRect().height - innerHeight) < 24,
        width: modal.getBoundingClientRect().width,
        viewportWidth: innerWidth,
        completeName: document.querySelector('.archive-entry-name')?.textContent,
        separateDownload: !!document.querySelector('.archive-entry-download')
      };
    })()`);
    assert(fullscreen.fullWidth && fullscreen.fullHeight, `Expected a full-screen viewer: ${JSON.stringify(fullscreen)}`);
    assert.equal(fullscreen.completeName, 'folder/Long archive report.pdf');
    assert.equal(fullscreen.separateDownload, true);
    const previews = await evaluate(cdp, `(async () => {
      document.querySelector('.archive-entry-name').click();
      for (let i = 0; i < 50 && !document.querySelector('#modal-archive-entry-preview iframe'); i++)
        await new Promise(resolve => setTimeout(resolve, 20));
      const preview = document.querySelector('#modal-archive-entry-preview');
      const isPdf = !!preview?.querySelector('iframe');
      preview?.querySelector('[data-close]').click();
      document.querySelectorAll('.archive-entry-name')[1].click();
      for (let i = 0; i < 50 && !document.querySelector('#modal-archive-entry-preview img'); i++)
        await new Promise(resolve => setTimeout(resolve, 20));
      const isImage = !!document.querySelector('#modal-archive-entry-preview img');
      return { isPdf, isImage, archiveRemainsOpen: document.querySelector('#modal-pdf-preview').classList.contains('open') };
    })()`);
    assert.equal(previews.isPdf, true);
    assert.equal(previews.isImage, true);
    assert.equal(previews.archiveRemainsOpen, true);
    console.log('PASS: archive viewer fills the viewport, full entry names remain clickable, PDF/image previews work, and entry downloads remain available.');
  } finally {
    cdp?.ws.close();
    browser.kill();
    server.closeAllConnections();
    server.close();
    await delay(300);
    const resolved = path.resolve(profile), temp = path.resolve(os.tmpdir()) + path.sep;
    if (resolved.startsWith(temp) && path.basename(resolved).startsWith('lths-archive-preview-')) {
      try { fs.rmSync(resolved, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
      catch (error) { if (!['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(error.code)) throw error; }
    }
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
  server.closeAllConnections();
  server.close();
});
