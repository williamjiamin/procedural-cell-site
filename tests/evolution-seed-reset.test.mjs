import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';
import { mountColonyPlayground } from '../src/evolution-playground-ui.mjs';
import {
  DEFAULT_SEED, GOAL_X, GOAL_Y, MIN_DT, MAX_DT, createToyColony, resetToyColony,
  parseToySeed, setToyKnobs, stepToyColony, addToyMarker, toyConcentrationAt,
} from '../src/evolution-playground.mjs';

test('visible seed accepts only bounded unsigned whole-number text', () => {
  assert.equal(parseToySeed('0'), 0);
  assert.equal(parseToySeed('00419'), DEFAULT_SEED);
  assert.equal(parseToySeed('4294967295'), 0xffffffff);
  for (const value of ['', ' ', '+1', '-1', '1.0', '1e3', '1\n', '１', '4294967296', '00000000000', null, 419, NaN]) {
    assert.equal(parseToySeed(value), null);
  }
});

test('same seed restores identical dot layout and trace with current slider settings retained', () => {
  const changed = setToyKnobs(createToyColony(8), { gradient: .88, fade: .42 });
  const old = addToyMarker(stepToyColony(changed));
  const first = resetToyColony(old, '19');
  const second = resetToyColony(addToyMarker(stepToyColony(first)), '19');
  assert.deepEqual(first, second);
  assert.deepEqual(first, createToyColony(19, { gradient: .88, fade: .42 }));
  assert.equal(first.steps, 0);
  assert.equal(first.concentration, 1);
  assert.equal(first.dots.length, 8);
  assert.notDeepEqual(first.dots, resetToyColony(old, '20').dots);
  assert.notDeepEqual(first.dots, old.dots);
  assert.equal(resetToyColony(old, 'invalid'), null);
  assert.equal(old.dots.length, 9);
  assert.equal(old.steps, 1);
  assert.deepEqual(stepToyColony(first), stepToyColony(second));
});

test('source is clamped before spatial attenuation or fade, and invalid values stay finite', () => {
  const state = createToyColony(1, { gradient: .75, fade: 1 });
  const near = [GOAL_X - .4, GOAL_Y];
  for (const [raw, expected] of [
    [Infinity, 0], [-Infinity, 0], [NaN, 0], ['1', 0], [-2, 0], [0, 0], [.6, .6],
    [3, 1], [Number.MAX_VALUE, 1], [1, 1],
  ]) {
    const perturbed = { ...state, concentration: raw };
    assert.equal(toyConcentrationAt(perturbed, GOAL_X, GOAL_Y), expected);
    assert.ok(Math.abs(toyConcentrationAt(perturbed, ...near) - expected / 2) < 1e-12);
    const stepped = stepToyColony(perturbed, Number.MAX_VALUE);
    assert.ok(Math.abs(stepped.concentration - expected * (1 - MAX_DT)) < 1e-12);
    assert.ok(stepped.dots.every(dot => Number.isFinite(dot.x) && Number.isFinite(dot.y)));
  }
  for (const coords of [[Infinity, GOAL_Y], [0, NaN], [-1, 1], [1, 2], ['1', 0]]) {
    assert.equal(toyConcentrationAt(state, ...coords), 0);
  }
});

test('high, low and nonfinite UI inputs cannot send the dimensionless value outside the unit interval', () => {
  for (const seed of [0, DEFAULT_SEED, 0xffffffff]) {
    for (const choice of [
      { gradient: 0, fade: 0 }, { gradient: 1, fade: 1 }, { gradient: 32, fade: -3 },
      { gradient: NaN, fade: Infinity }, { gradient: '0.5', fade: undefined },
    ]) {
      let state = setToyKnobs(createToyColony(seed), choice);
      for (let i = 0; i < 300; i++) {
        const previous = state.concentration;
        state = stepToyColony(state, i % 2 ? MIN_DT : MAX_DT);
        assert.ok(Number.isFinite(state.concentration) && state.concentration >= 0 && state.concentration <= previous);
        assert.equal(state.dots.length, 8);
      }
    }
  }
});

const nodes = function* (n) {
  if (n.tagName) yield n;
  for (const c of n.childNodes ?? []) yield* nodes(c);
};
const attrs = n => Object.fromEntries(n?.attrs?.map(a => [a.name, a.value]) ?? []);
const source = readFileSync(new URL('../evolution.html', import.meta.url), 'utf8');
const html = [...nodes(parse(source))];
const find = id => {
  const matches = html.filter(n => attrs(n).id === id);
  assert.equal(matches.length, 1, id);
  return matches[0];
};

test('both static native sliders have a stable accessible name and matching initial value text', () => {
  for (const [field, value, label] of [
    ['gradient', '0.50', 'Gradient strength'], ['fade', '0.22', 'Toy nutrient fade'],
  ]) {
    const input = attrs(find('toy-' + field));
    assert.equal(input.type, 'range');
    assert.equal(input['aria-valuetext'], value + ' of 1');
    assert.equal(find(input['aria-labelledby']).childNodes[0].value, label);
    const output = find('toy-' + field + '-value');
    assert.equal(output.childNodes[0].value, value);
    assert.equal(attrs(output)['aria-hidden'], 'true');
  }
});

test('starting seed has a native label, visible range help, and an initially disabled reset', () => {
  const seed = attrs(find('toy-seed'));
  assert.ok(html.some(n => n.tagName === 'label' && attrs(n).for === seed.id));
  assert.match(find(seed['aria-describedby']).childNodes[0].value, /0 to 4294967295/);
  assert.equal(seed.inputmode, 'numeric');
  assert.equal(seed.value, String(DEFAULT_SEED));
  assert.equal(seed.disabled, '');
  assert.equal(find('toy-reset').tagName, 'button');
  assert.equal(attrs(find('toy-reset')).disabled, '');
});

test('mounted reset clears the toy clock, replays the chosen layout, and updates readouts', () => {
  // Inert DOM seam: only APIs called by the toy component; no older stage or browser services.
  class FixtureNode {
    constructor() {
      this.attrs = new Map();
      this.handlers = new Map();
      this.children = [];
      this.style = {};
      this.dataset = {};
      this.isConnected = true;
      this.disabled = true;
    }
    addEventListener(type, callback) { this.handlers.set(type, callback); }
    emit(type) { this.handlers.get(type)?.(); }
    setAttribute(key, value) { this.attrs.set(key, String(value)); }
    getAttribute(key) { return this.attrs.get(key) ?? null; }
    removeAttribute(key) { this.attrs.delete(key); }
    append(node) { node.parent = this; this.children.push(node); }
    remove() { this.parent.children = this.parent.children.filter(node => node !== this); }
  }
  const fixture = new Map(html.map(attrs).filter(n => n.id?.startsWith('toy-')).map(n => [n.id, new FixtureNode()]));
  const root = new FixtureNode();
  root.querySelector = selector => fixture.get(selector.slice(1));
  root.ownerDocument = { createElementNS: () => new FixtureNode() };
  let sequence = 0;
  const queue = new Map();
  const env = {
    location: { search: '' },
    requestAnimationFrame: callback => { queue.set(++sequence, callback); return sequence; },
    cancelAnimationFrame: id => queue.delete(id),
  };
  assert.ok(mountColonyPlayground(root, env));
  const el = name => fixture.get('toy-' + name);
  const coords = () => el('marker-layer').children.map(n => [n.getAttribute('cx'), n.getAttribute('cy')]);
  const initial = coords();
  el('gradient').valueAsNumber = .98;
  el('fade').valueAsNumber = .79;
  el('gradient').emit('input');
  el('seed').value = '4294967296';
  el('seed').emit('input');
  el('reset').emit('click');
  assert.equal(el('seed').getAttribute('aria-invalid'), 'true');
  assert.match(el('status').textContent, /board was not reset/);
  assert.deepEqual(coords(), initial);
  el('seed').value = '4294967295';
  el('seed').emit('input');
  el('reset').emit('click');
  const chosen = coords();
  assert.notDeepEqual(chosen, initial);
  el('step').emit('click');
  el('add').emit('click');
  el('play').emit('click');
  assert.equal(queue.size, 1);
  el('reset').emit('click');
  assert.equal(queue.size, 0);
  assert.deepEqual(coords(), chosen);
  assert.equal(el('steps').textContent, '0');
  assert.equal(el('concentration').textContent, '1.000');
  assert.equal(el('fade').getAttribute('aria-valuetext'), '0.79 of 1');
  assert.equal(el('history-source').getAttribute('points').split(' ').length, 1);
});
