import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';

import { createToyHistory, HISTORY_STEPS } from '../src/evolution-history.mjs';
import {
  TICK, MAX_MARKERS, createToyColony, advanceToyClock, stepToyColony, addToyMarker, toyConcentrationAt,
} from '../src/evolution-playground.mjs';
import {
  buildEvolutionLearningMetadata, renderEvolutionLearningMetadata,
} from '../src/evolution-learning-metadata.mjs';

const root = new URL('../', import.meta.url);
const origin = 'https://williamjiamin.github.io';
const mount = '/procedural-cell-site/';
const page = origin + mount + 'evolution.html';
const local = path => new URL(path, root);
const read = path => readFileSync(local(path), 'utf8');
const doc = parse(read('evolution.html'));
const elements = function* (node) {
  if (node.tagName) yield node;
  for (const child of node.childNodes ?? []) yield* elements(child);
};
const all = [...elements(doc)];
const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value;
const named = (nodes, id) => nodes.filter(n => attr(n, 'id') === id);
const content = node => (node.childNodes ?? []).map(n => n.value ?? content(n)).join('');

function requireLocalResource(url) {
  const actual = new URL(url, page);
  assert.equal(actual.origin, origin, url);
  assert.ok(actual.pathname.startsWith(mount), url);
  assert.equal(actual.search, '', url);
  const path = actual.pathname.slice(mount.length) || 'index.html';
  assert.match(path, /^[a-zA-Z0-9_./-]+$/);
  assert.ok(statSync(local(path)).isFile(), url);
  if (actual.hash) {
    const fragment = decodeURIComponent(actual.hash.slice(1));
    assert.equal(named([...elements(parse(read(path)))], fragment).length, 1, url);
  }
  return path;
}

function checkChart(plot) {
  const points = {};
  for (const [kind, str] of Object.entries(plot)) {
    points[kind] = str ? str.split(' ').map(p => p.split(',').map(Number)) : [];
    assert.ok(points[kind].length <= HISTORY_STEPS);
    for (const [i, [x, y]] of points[kind].entries()) {
      assert.ok(Number.isFinite(x) && x >= 4 && x <= 356);
      assert.ok(Number.isFinite(y) && y >= 4 && y <= 91);
      if (i) assert.ok(x > points[kind][i - 1][0]);
    }
  }
  assert.equal(points.source.length, points.position.length);
  assert.equal(points.source.length, points.count.length);
  return points;
}
const finalY = series => series.at(-1)[1];

test('metadata exists once, is byte-stable after indentation, and is generated offline', () => {
  const scripts = named(all, 'evolution-learning-metadata');
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].tagName, 'script');
  assert.equal(attr(scripts[0], 'type'), 'application/ld+json');
  assert.equal(content(scripts[0]).trim().replace(/\r\n/g, '\n').replace(/^  /gm, ''),
    renderEvolutionLearningMetadata());
  assert.deepEqual(JSON.parse(content(scripts[0])), buildEvolutionLearningMetadata());
  assert.notEqual(buildEvolutionLearningMetadata(), buildEvolutionLearningMetadata());
  assert.ok(!renderEvolutionLearningMetadata().includes('\r'));
});

test('STEM details refer to the real static page, source section, and language', () => {
  const m = buildEvolutionLearningMetadata();
  assert.equal(m['@context'], 'https://schema.org');
  assert.deepEqual(m['@type'], ['WebPage', 'LearningResource']);
  assert.equal(m.url, page);
  assert.equal(m.inLanguage, attr(all.find(n => n.tagName === 'html'), 'lang'));
  assert.equal(m.educationalUse, 'STEM exploration');
  assert.equal(m.learningResourceType, 'Interactive model');
  assert.match(m.teaches, /dimensionless marker playground/);
  const section = named(all, 'gradient-playground')[0];
  assert.equal(section.tagName, 'section');
  const label = named(all, attr(section, 'aria-labelledby'))[0];
  assert.equal(m.hasPart.name, content(label));
  assert.equal(m.isAccessibleForFree, true);
});

test('every evolution-page href, src, and linked metadata resource resolves from pinned local files', () => {
  const refs = all.flatMap(node => ['href', 'src'].map(k => attr(node, k)).filter(Boolean));
  const model = buildEvolutionLearningMetadata();
  const localPaths = new Set([...refs, model.url, model.isPartOf.url, model.hasPart.url].map(requireLocalResource));
  assert.ok(refs.includes('morphogenesis-lab.html#isomorphic-preview'));
  assert.ok(refs.includes('morphogenesis-lab.html#micro-clinic'));
  assert.ok(refs.includes('#gradient-playground'));
  assert.deepEqual([...localPaths].sort(), [
    'cell_stage_demo.css', 'cell_stage_demo.js', 'evolution.html', 'index.html',
    'morphogenesis-lab.html', 'privacy.html', 'src/evolution-playground-ui.mjs',
    'styles.css', 'support.html', 'terms.html',
  ]);
  const canonical = all.filter(n => n.tagName === 'link' && attr(n, 'rel') === 'canonical');
  assert.equal(canonical.length, 1);
  assert.equal(attr(canonical[0], 'href'), model.url);
});

test('six existing sitemap routes still exist locally and the canonical appears once', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]);
  assert.equal(urls.length, 6);
  assert.equal(new Set(urls).size, 6);
  assert.equal(urls.filter(url => url === page).length, 1);
  assert.deepEqual(urls.map(requireLocalResource).sort(),
    ['evolution.html', 'index.html', 'morphogenesis-lab.html', 'privacy.html', 'support.html', 'terms.html']);
});

test('toy widget retains labeled controls, unique chart nodes, and non-graph readouts', () => {
  const widget = named(all, 'gradient-playground')[0];
  const children = [...elements(widget)];
  for (const id of ['toy-gradient', 'toy-fade']) {
    const [slider, extra] = named(children, id);
    assert.equal(extra, undefined);
    assert.equal(slider.tagName, 'input');
    for (const [name, value] of [['type', 'range'], ['min', '0'], ['max', '1'], ['step', '0.01'], ['disabled', '']]) {
      assert.equal(attr(slider, name), value);
    }
    assert.ok(children.some(n => n.tagName === 'label' && [...elements(n)].includes(slider)));
  }
  for (const id of ['toy-history-source', 'toy-history-position', 'toy-history-count', 'toy-count', 'toy-concentration', 'toy-position']) {
    assert.equal(named(children, id).length, 1);
  }
  assert.match(content(widget), /unitless teaching choices/);
});

test('all traces start empty or with exactly one sample; a same-step Add changes only manual-count semantics', () => {
  const history = createToyHistory();
  assert.deepEqual(history.plot(), { source: '', position: '', count: '' });
  const state = createToyColony();
  history.record(state);
  const before = checkChart(history.plot());
  history.record(addToyMarker(state));
  const after = checkChart(history.plot());
  assert.equal(after.count.length, 1);
  assert.equal(after.source[0][1], before.source[0][1]);
  assert.ok(finalY(after.count) < finalY(before.count));
  assert.equal(MAX_MARKERS, 24);
});

test('fixed-clock batches and single-step monitoring generate identical bounded traces', () => {
  const initial = createToyColony();
  const one = createToyHistory();
  const batch = createToyHistory();
  one.record(initial);
  batch.record(initial);
  let manual = initial;
  let live = { state: initial, carry: 0 };
  for (let i = 0; i < 48; i++) {
    for (let j = 0; j < 4; j++) {
      manual = stepToyColony(manual);
      one.record(manual);
    }
    live = advanceToyClock(live.state, live.carry, TICK * 4, batch.record);
  }
  assert.deepEqual(live.state, manual);
  assert.deepEqual(batch.plot(), one.plot());
  const chart = checkChart(batch.plot());
  assert.equal(chart.source.length, HISTORY_STEPS);
  assert.ok(chart.count.every(([, y]) => y === finalY(chart.count)));
});

test('high/low toy controls update only dimensionless position and source; no automatic marker count', () => {
  const check = (gradient, fade) => {
    let state = createToyColony(419, { gradient, fade });
    const history = createToyHistory();
    history.record(state);
    for (let i = 0; i < 256; i++) {
      state = stepToyColony(state);
      history.record(state);
      for (const [x, y] of [[0, 0], [1, 1], [0.8, 0.5], [0.7, 0.4]]) {
        const level = toyConcentrationAt(state, x, y);
        assert.ok(Number.isFinite(level) && level >= 0 && level <= 1);
      }
    }
    assert.equal(state.dots.length, 8);
    return checkChart(history.plot());
  };
  const low = check(0, 0);
  const high = check(1, 0);
  const fade = check(1, 1);
  assert.equal(finalY(low.source), 4);
  assert.equal(finalY(high.source), 4);
  assert.ok(finalY(fade.source) > 80);
  assert.ok(finalY(high.position) < finalY(low.position));
  assert.ok(finalY(fade.position) > finalY(high.position));
  assert.equal(finalY(fade.count), finalY(low.count));
});

test('observer is notified once per accepted tick and never for a stalled clock', () => {
  const seen = [];
  const collect = s => seen.push(s.steps);
  const state = createToyColony();
  advanceToyClock(state, 0, 0, collect);
  advanceToyClock(state, 0, 3 * TICK, collect);
  assert.deepEqual(seen, [1, 2, 3]);
  advanceToyClock({ ...state, steps: Number.MAX_SAFE_INTEGER }, 0, TICK, collect);
  assert.deepEqual(seen, [1, 2, 3]);
});
