import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  DEFAULT_KNOBS, TICK, MIN_DT, MAX_DT, MAX_MARKERS, MAX_CATCHUP_TICKS, GOAL_X, GOAL_Y,
  createToyColony, setToyKnobs, addToyMarker, validToyDelta,
  stepToyColony, advanceToyClock, toyConcentrationAt,
} from '../src/evolution-playground.mjs';

const page = readFileSync(new URL('../evolution.html', import.meta.url), 'utf8');
const loop = (start, n, dt = TICK) => Array.from({ length: n }).reduce(s => stepToyColony(s, dt), start);
const choices = (gradient, fade) => ({ gradient, fade });

test('positive finite delta has strict internal bounds', () => {
  assert.equal(validToyDelta(Number.MIN_VALUE), MIN_DT);
  assert.equal(validToyDelta(TICK), TICK);
  assert.equal(validToyDelta(Number.MAX_VALUE), MAX_DT);
});
for (const [label, dt] of [
  ['zero', 0], ['negative', -1], ['nan', NaN], ['infinite', Infinity], ['negative-infinite', -Infinity],
  ['string', '0.01'], ['null', null], ['bool', true],
]) {
  test('invalid clock: ' + label, () => {
    const state = createToyColony();
    assert.equal(validToyDelta(dt), null);
    assert.equal(stepToyColony(state, dt), state);
    assert.deepEqual(advanceToyClock(state, TICK / 2, dt), { state, carry: TICK / 2, advanced: 0 });
  });
}
test('one seed and schedule produce exactly the same 720 states and tick count', () => {
  const a = createToyColony(123);
  const b = createToyColony(123);
  let left = a;
  let right = b;
  for (let i = 0; i < 720; i++) {
    if (i % 60 === 0) {
      const next = choices((i % 240) / 240, 0.31);
      left = setToyKnobs(left, next);
      right = setToyKnobs(right, next);
    }
    left = stepToyColony(left);
    right = stepToyColony(right);
    assert.deepEqual(left, right);
    assert.equal(left.steps, i + 1);
  }
  assert.equal(a.steps, 0);
  assert.notDeepEqual(a.dots, createToyColony(124).dots);
});
test('seed accepts normal zero and falls back on invalid type or range', () => {
  assert.equal(createToyColony(0).seed, 0);
  for (const invalid of [NaN, {}, '419', -1, 0x100000000, Infinity]) {
    assert.deepEqual(createToyColony(invalid), createToyColony());
  }
});
test('a zero gradient leaves markers still; positive gradient steers only this toy', () => {
  const still = createToyColony(5, choices(0, 0.3));
  const moving = createToyColony(5, choices(0.9, 0.3));
  const a = loop(still, 60);
  const b = loop(moving, 60);
  assert.deepEqual(a.dots, still.dots);
  assert.ok(b.dots.every((p, i) => p.x > still.dots[i].x && p.x < GOAL_X));
  assert.equal(a.steps, b.steps);
  assert.equal(a.concentration, b.concentration);
});
test('fade affects the painted value and model displacement without changing the count', () => {
  const a = loop(createToyColony(55, choices(0.8, 0)), 180);
  const b = loop(createToyColony(55, choices(0.8, 1)), 180);
  assert.equal(a.dots.length, 8);
  assert.equal(b.dots.length, 8);
  assert.equal(a.concentration, 1);
  assert.ok(b.concentration >= 0 && b.concentration < 0.1);
  assert.ok(b.dots.every((p, i) => p.x < a.dots[i].x));
});
test('replay stability despite equivalent pieces of wall-clock time', () => {
  const init = createToyColony(12, choices(0.62, 0.95));
  const expected = loop(init, 360);
  let current = { state: init, carry: 0, advanced: 0 };
  for (let i = 0; i < 720; i++) current = advanceToyClock(current.state, current.carry, TICK / 2);
  assert.equal(current.state.steps, 360);
  assert.deepEqual(current.state, expected);
  assert.equal(current.carry, 0);
});
test('tab arrival never creates an uncontrolled catch-up', () => {
  const init = createToyColony(7);
  const fresh = advanceToyClock(init, TICK / 4, Number.MAX_VALUE);
  assert.equal(fresh.state.steps, MAX_CATCHUP_TICKS);
  assert.equal(fresh.advanced, MAX_CATCHUP_TICKS);
  assert.ok(fresh.carry >= 0 && fresh.carry < TICK);
  assert.equal(advanceToyClock(init, NaN, TICK).state.steps, 1);
});
test('knobs update next-step behavior without rewinding the clock or reseeding', () => {
  const init = loop(createToyColony(8), 19);
  const toggled = setToyKnobs(init, choices(0, 1));
  assert.equal(toggled.steps, 19);
  assert.equal(toggled.dots, init.dots);
  assert.notEqual(stepToyColony(toggled).concentration, stepToyColony(init).concentration);
  assert.equal(stepToyColony(toggled).dots, init.dots);
});
test('invalid knob values keep previous values and finite extremes saturate', () => {
  const state = createToyColony(8);
  assert.equal(setToyKnobs(state, choices(NaN, Infinity)), state);
  assert.equal(setToyKnobs(state, choices('1', null)), state);
  assert.deepEqual(setToyKnobs(state, choices(Number.MAX_VALUE, -100)).knobs, choices(1, 0));
  assert.deepEqual(createToyColony(8, null).knobs, DEFAULT_KNOBS);
});
test('manual additions are deterministic and bounded, with no automatic population change', () => {
  let state = createToyColony(12);
  let replay = createToyColony(12);
  for (let i = 0; i < MAX_MARKERS + 30; i++) {
    state = addToyMarker(state);
    replay = addToyMarker(replay);
  }
  assert.equal(state.dots.length, MAX_MARKERS);
  assert.equal(state.steps, 0);
  assert.equal(addToyMarker(state), state);
  assert.deepEqual(state, replay);
  assert.equal(loop(state, 500).dots.length, MAX_MARKERS);
  assert.equal(new Set(state.dots.map(p => p.id)).size, MAX_MARKERS);
});
test('long runs and static field samples remain finite and bounded', () => {
  for (const knobs of [choices(0, 0), choices(1, 0), choices(0, 1), choices(1, 1)]) {
    const model = loop(createToyColony(42, knobs), 5600, Number.MAX_VALUE);
    assert.ok(Number.isFinite(model.concentration) && model.concentration >= 0 && model.concentration <= 1);
    assert.equal(model.steps, 5600);
    assert.equal(toyConcentrationAt(model, GOAL_X, GOAL_Y), model.concentration);
    for (let y = 0; y <= 10; y++) {
      for (let x = 0; x <= 10; x++) {
        const v = toyConcentrationAt(model, x / 10, y / 10);
        assert.ok(Number.isFinite(v) && v >= 0 && v <= model.concentration);
      }
    }
    for (const dot of model.dots) assert.ok([dot.x, dot.y].every(v => Number.isFinite(v) && v >= 0 && v <= 1));
  }
  for (const bad of [Infinity, -Infinity, NaN, '0.5', -0.005, 1.005]) {
    assert.equal(toyConcentrationAt(createToyColony(), bad, 0.5), 0);
  }
});
test('the visible page owns a single isolated panel, semantic controls, and old EV1 link', () => {
  assert.equal((page.match(/data-colony-playground/g) || []).length, 1);
  assert.match(page, /href="#gradient-playground"/);
  assert.match(page, /id="evolution-canvas"/);
  assert.match(page, /defer src="cell_stage_demo\.js"/);
  assert.match(page, /type="module" src="src\/evolution-playground-ui\.mjs"/);
  assert.match(page, /id="toy-gradient" type="range"[^>]*disabled/);
  assert.match(page, /id="toy-fade" type="range"[^>]*disabled/);
  assert.match(page, /role="status" aria-live="polite"/);
  assert.match(page, /not measurements or predictions about living cells/);
});
test('JSON-LD mirrors the visible teaching model and existing apex path', () => {
  const match = page.match(/<script type="application\/ld\+json" id="evolution-learning-metadata">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const doc = JSON.parse(match[1]);
  assert.deepEqual(doc['@type'], ['WebPage', 'LearningResource']);
  assert.equal(doc['@context'], 'https://schema.org');
  assert.equal(doc.url, page.match(/<link rel="canonical" href="([^"]+)"/)[1]);
  assert.equal(doc.url, 'https://williamjiamin.github.io/procedural-cell-site/evolution.html');
  assert.match(doc.description, /teaching illustration/);
  assert.equal(doc.educationalUse, 'STEM exploration');
  assert.doesNotMatch(match[1], /Offer|aggregateRating|review|buy|checkout/);
});
