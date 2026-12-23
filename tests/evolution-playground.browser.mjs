/** Optional real Chromium test for the staged local page. No package downloads. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const binary = process.env.CELL_CHROMIUM;
const root = fileURLToPath(new URL('..', import.meta.url));
const assets = new Map([
  ['evolution.html', 'text/html; charset=utf-8'], ['styles.css', 'text/css'],
  ['cell_stage_demo.css', 'text/css'], ['cell_stage_demo.js', 'text/javascript'],
  ['src/evolution-playground.mjs', 'text/javascript'],
  ['src/evolution-field-guide.mjs', 'text/javascript'],
  ['src/evolution-notebook.mjs', 'text/javascript'],
  ['src/evolution-history.mjs', 'text/javascript'],
  ['src/evolution-playground-ui.mjs', 'text/javascript'],
  ['interop/cell_stage/presets/reference_evolution.v1.json', 'application/json'],
]);

function connect(proc) {
  let serial = 0;
  let buffer = '';
  const pending = new Map();
  const problems = [];
  const requests = [];
  const nonSuccess = [];
  proc.stdio[4].setEncoding('utf8');
  proc.stdio[4].on('data', chunk => {
    buffer += chunk;
    for (;;) {
      const first = buffer.indexOf('\0');
      if (first < 0) break;
      const line = buffer.slice(0, first);
      buffer = buffer.slice(first + 1);
      const msg = JSON.parse(line);
      const run = pending.get(msg.id);
      if (run) {
        pending.delete(msg.id);
        if (msg.error) run.reject(new Error(msg.error.message));
        else run.resolve(msg.result);
      } else if (msg.method === 'Runtime.exceptionThrown') {
        problems.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
      } else if (msg.method === 'Network.requestWillBeSent') {
        requests.push(msg.params.request.url);
      } else if (msg.method === 'Network.responseReceived' && msg.params.response.status >= 400) {
        nonSuccess.push(msg.params.response.url);
      }
    }
  });
  proc.once('exit', () => { for (const run of pending.values()) run.reject(new Error('Chromium exited')); });
  proc.stdio[3].on('error', () => {});
  function send(method, params = {}, sessionId) {
    const id = ++serial;
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        pending.delete(id);
        reject(new Error('No local DevTools reply for ' + method));
      }, 6000);
      pending.set(id, {
        resolve: value => { clearTimeout(timeout); resolve(value); },
        reject: error => { clearTimeout(timeout); reject(error); },
      });
      proc.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
    });
  }
  return { send, problems, requests, nonSuccess };
}

async function until(fn) {
  for (let i = 0; i < 150; i++) {
    if (await fn()) return;
    await new Promise(done => setTimeout(done, 20));
  }
  throw new Error('Local page did not reach expected state');
}

test('actual evolution.html: mobile and desktop toy controls, history, preserved original shell, and opt-out', { skip: !binary, timeout: 45000 }, async () => {
  const temp = await mkdtemp(join(tmpdir(), 'cell-toy-browser-'));
  const server = createServer(async (req, res) => {
    try {
      const key = new URL(req.url, 'http://127.0.0.1').pathname.slice(1);
      if (key === 'favicon.ico') { res.writeHead(204); res.end(); return; }
      if (!assets.has(key)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': assets.get(key), 'Cache-Control': 'no-store' });
      res.end(await readFile(join(root, key)));
    } catch {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const proc = spawn(binary, [
    '--headless', '--remote-debugging-pipe', '--no-first-run', '--disable-background-networking',
    '--disable-component-update', '--disable-default-apps', '--disable-sync', '--disable-dev-shm-usage',
    '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + temp, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] });
  let chromeErrors = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', s => { chromeErrors = (chromeErrors + s).slice(-12000); });
  const dev = connect(proc);
  try {
    const { targetId } = await dev.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await dev.send('Target.attachToTarget', { targetId, flatten: true });
    const run = (method, params) => dev.send(method, params, sessionId);
    await run('Page.enable');
    await run('DOM.enable');
    await run('Accessibility.enable');
    await run('Runtime.enable');
    await run('Network.enable');
    await run('Network.setBlockedURLs', { urls: ['https://*'] });
    const get = async expression => {
      const result = await run('Runtime.evaluate', { expression, returnByValue: true });
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'Page evaluation failed');
      return result.result.value;
    };
    for (const width of [375, 1440]) {
      await run('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: width === 375 });
      await run('Page.navigate', { url: origin + '/evolution.html' });
      await until(() => get('document.querySelector("[data-colony-playground]")?.dataset.toyReady === "true"'));
      await until(() => get('/preset/i.test(document.querySelector("#feedback")?.textContent ?? "")'));
      const before = await get('document.querySelector("[data-toy-marker]").getAttribute("cx")');
      const dots = () => get('[...document.querySelectorAll("[data-toy-marker]")].map(d => [d.getAttribute("cx"), d.getAttribute("cy")])');
      const initialDots = await dots();
      const axSlider = async selector => {
        const {root: document} = await run('DOM.getDocument');
        const {nodeId} = await run('DOM.querySelector', {nodeId: document.nodeId, selector});
        const {nodes} = await run('Accessibility.getPartialAXTree', {nodeId, fetchRelatives: false});
        return nodes[0];
      };
      for (const [selector, label, value] of [
        ['#toy-gradient', 'Gradient strength', '0.50 of 1'], ['#toy-fade', 'Toy nutrient fade', '0.22 of 1'],
      ]) {
        const slider = await axSlider(selector);
        assert.equal(slider.role.value, 'slider');
        assert.equal(slider.name.value, label);
        // Chromium's native range AX snapshot can expose raw numeric values.
        // Check the authored ARIA text at the control separately from AX role/name.
        assert.equal(await get('document.querySelector(' + JSON.stringify(selector) + ').getAttribute("aria-valuetext")'), value);
      }
      assert.equal(await get('Number(document.querySelector("#toy-count").textContent)'), 8);
      assert.equal(await get('Number(document.querySelector("#toy-steps").textContent)'), 0);
      assert.equal(await get('document.documentElement.scrollWidth <= innerWidth + 1'), true);
      assert.equal(await get('document.querySelector("#toy-history-source").getAttribute("points").split(" ").length'), 1);
      assert.equal(await get('document.querySelector(".toy-history").getBoundingClientRect().right <= innerWidth'), true);
      const originalCount = await get('Number(document.querySelector("#tick-count").textContent)');
      const initialPosition = await get('Number(document.querySelector("#toy-position").textContent)');
      await get('document.querySelector(".toy-link").click()');
      assert.equal(await get('location.hash'), '#gradient-playground');
      await get('document.querySelector("#toy-gradient").focus()');
      await run('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
      await run('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 });
      assert.equal(await get('Number(document.querySelector("#toy-gradient-value").textContent)'), 0);
      assert.equal(await get('document.querySelector("#toy-gradient").getAttribute("aria-valuetext")'), '0.00 of 1');
      await get('document.querySelector("#toy-step").click()');
      assert.equal(await get('document.querySelector("[data-toy-marker]").getAttribute("cx")'), before);
      await run('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await run('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      assert.equal(await get('Number(document.querySelector("#toy-gradient-value").textContent)'), 1);
      assert.equal(await get('document.querySelector("#toy-gradient").getAttribute("aria-valuetext")'), '1.00 of 1');
      await get('document.querySelector("#toy-step").click()');
      assert.ok(Number(await get('document.querySelector("[data-toy-marker]").getAttribute("cx")')) > Number(before));
      assert.ok(await get('Number(document.querySelector("#toy-position").textContent)') > initialPosition);
      assert.equal(await get('document.querySelector("#toy-history-position").getAttribute("points").split(" ").length'), 3);
      const countTrace = await get('document.querySelector("#toy-history-count").getAttribute("points")');
      await get('document.querySelector("#toy-add").click()');
      assert.equal(await get('document.querySelectorAll("[data-toy-marker]").length'), 9);
      assert.equal(await get('Number(document.querySelector("#toy-count").textContent)'), 9);
      assert.notEqual(await get('document.querySelector("#toy-history-count").getAttribute("points")'), countTrace);
      await get('document.querySelector("#toy-fade").focus()');
      await run('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      await run('Input.dispatchKeyEvent', { type: 'keyUp', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
      const concentration = await get('Number(document.querySelector("#toy-concentration").textContent)');
      await get('document.querySelector("#toy-play").click()');
      await until(() => get('Number(document.querySelector("#toy-steps").textContent) >= 10'));
      await get('document.querySelector("#toy-play").click()');
      const paused = await get('Number(document.querySelector("#toy-steps").textContent)');
      await new Promise(done => setTimeout(done, 80));
      assert.equal(await get('Number(document.querySelector("#toy-steps").textContent)'), paused);
      assert.ok(await get('Number(document.querySelector("#toy-concentration").textContent)') < concentration);
      assert.ok(await get('document.querySelector("#toy-history-source").getAttribute("points").split(" ").length') >= 11);
      await get('document.querySelector("#toy-reset").click()');
      assert.equal(await get('Number(document.querySelector("#toy-steps").textContent)'), 0);
      assert.equal(await get('document.querySelector("[data-toy-marker]").getAttribute("cx")'), before);
      assert.equal(await get('Number(document.querySelector("#toy-fade-value").textContent)'), 1);
      assert.equal(await get('JSON.parse(document.querySelector("#evolution-learning-metadata").textContent)["@type"].includes("LearningResource")'), true);
      assert.equal(await get('document.querySelector("#toy-history-source").getAttribute("points").split(" ").length'), 1);
      assert.equal(await get('Number(document.querySelector("#tick-count").textContent)'), originalCount);
      assert.deepEqual(await dots(), initialDots);
      const enterSeed = async text => {
        await get('{ const seed = document.querySelector("#toy-seed"); seed.focus(); seed.select(); }');
        await run('Input.insertText', {text});
      };
      const activateReset = () => get('document.querySelector("#toy-reset").click()');
      await enterSeed('4294967296');
      await activateReset();
      assert.deepEqual(await dots(), initialDots);
      assert.equal(await get('document.querySelector("#toy-seed").getAttribute("aria-invalid")'), 'true');
      assert.match(await get('document.querySelector("#toy-status").textContent'), /board was not reset/);
      await enterSeed('4294967295');
      await activateReset();
      const chosenDots = await dots();
      assert.notDeepEqual(chosenDots, initialDots);
      assert.equal(await get('document.querySelector("#toy-seed").hasAttribute("aria-invalid")'), false);
      assert.match(await get('document.querySelector("#toy-status").textContent'), /4294967295/);
      await get('document.querySelector("#toy-add").click()');
      await get('document.querySelector("#toy-play").click()');
      await until(() => get('Number(document.querySelector("#toy-steps").textContent) >= 2'));
      await activateReset();
      await new Promise(done => setTimeout(done, 65));
      assert.deepEqual(await dots(), chosenDots);
      assert.equal(await get('document.querySelector("#toy-steps").textContent'), '0');
      assert.equal(await get('document.querySelector("#toy-concentration").textContent'), '1.000');
      assert.equal(await get('document.querySelector("#toy-fade").getAttribute("aria-valuetext")'), '1.00 of 1');
      assert.equal(await get('document.querySelector("#toy-history-source").getAttribute("points").split(" ").length'), 1);
    }
    await run('Page.navigate', { url: origin + '/evolution.html?cell_stage_kill=1' });
    await until(() => get('document.querySelector("#toy-status")?.textContent.includes("switch is off")'));
    assert.equal(await get('document.querySelector("#toy-step").disabled && document.querySelector("#toy-seed").disabled && document.querySelector("#toy-reset").disabled && document.querySelector("#step").disabled'), true);
    assert.deepEqual(dev.problems, []);
    assert.deepEqual(dev.nonSuccess, []);
    assert.equal(dev.requests.every(url => url.startsWith(origin + '/') || url.startsWith('data:')), true);
    console.log('Native Chromium local interactions: 375px + 1440px; native slider labels/values, deterministic seed reset, history, kill switch, and no outgoing traffic.');
  } catch (err) {
    if (chromeErrors) console.error(chromeErrors);
    throw err;
  } finally {
    proc.kill('SIGTERM');
    if (proc.exitCode === null && proc.signalCode === null) {
      await Promise.race([once(proc, 'exit'), new Promise(done => setTimeout(done, 1000))]);
    }
    server.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }
});
