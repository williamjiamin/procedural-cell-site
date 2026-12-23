import {
  createToyColony, setToyKnobs, stepToyColony, advanceToyClock, addToyMarker, parseToySeed, resetToyColony,
  MAX_MARKERS, GOAL_X, GOAL_Y,
} from './evolution-playground.mjs';
import { createToyHistory } from './evolution-history.mjs';
import { mountNotebook } from './evolution-notebook.mjs';
import { mountFieldGuide } from './evolution-field-guide.mjs';

const NS = 'http://www.w3.org/2000/svg';
const WIDTH = 600;
const HEIGHT = 300;
const round = n => n.toFixed(3);

export function mountColonyPlayground(root, env = globalThis) {
  if (!root || root.dataset.toyReady) return null;
  const fields = {};
  for (const key of [
    'gradient', 'fade', 'gradient-value', 'fade-value', 'seed', 'play', 'step', 'add', 'reset',
    'count', 'steps', 'concentration', 'position', 'status', 'halos', 'trails', 'marker-layer',
    'history-source', 'history-position', 'history-count',
  ]) {
    fields[key] = root.querySelector('#toy-' + key);
    if (!fields[key]) return null;
  }

  if (new URLSearchParams(env.location?.search || '').get('cell_stage_kill') === '1') {
    fields.status.textContent = 'The local simulation switch is off.';
    return null;
  }
  if (typeof env.requestAnimationFrame !== 'function' || typeof env.cancelAnimationFrame !== 'function') {
    fields.status.textContent = 'Live preview is unavailable in this browser.';
    return null;
  }

  root.dataset.toyReady = 'true';
  const doc = root.ownerDocument;
  const visuals = [];
  const controls = ['gradient', 'fade', 'seed', 'play', 'step', 'add', 'reset'];
  let model = createToyColony();
  let history = createToyHistory();
  let ticket = null;
  let stamp = null;
  let carry = 0;
  let playing = false;
  let frameOwner = null;

  function render() {
    const { dots, steps, concentration, knobs } = model;
    fields.count.textContent = String(dots.length);
    fields.steps.textContent = String(steps);
    fields.concentration.textContent = concentration.toFixed(3);
    fields.position.textContent = history.record(model).position.toFixed(3);
    for (const key of ['gradient', 'fade']) {
      const value = knobs[key].toFixed(2);
      const text = value + ' of 1';
      const output = fields[key + '-value'];
      if (output.textContent !== value) output.textContent = value;
      if (fields[key].getAttribute('aria-valuetext') !== text) fields[key].setAttribute('aria-valuetext', text);
    }
    fields.halos.style.opacity = String(0.12 + 0.65 * concentration);
    fields.add.disabled = dots.length >= MAX_MARKERS;
    for (const [series, points] of Object.entries(history.plot())) {
      fields['history-' + series].setAttribute('points', points);
    }
    for (let i = 0; i < dots.length; i += 1) {
      const dot = dots[i];
      if (!visuals[i]) {
        const line = doc.createElementNS(NS, 'line');
        const circle = doc.createElementNS(NS, 'circle');
        circle.setAttribute('r', '5');
        circle.dataset.toyMarker = String(dot.id);
        fields.trails.append(line);
        fields['marker-layer'].append(circle);
        visuals[i] = { line, circle };
      }
      const { line, circle } = visuals[i];
      line.setAttribute('x1', round(dot.fromX * WIDTH));
      line.setAttribute('y1', round(dot.fromY * HEIGHT));
      line.setAttribute('x2', round(dot.x * WIDTH));
      line.setAttribute('y2', round(dot.y * HEIGHT));
      circle.setAttribute('cx', round(dot.x * WIDTH));
      circle.setAttribute('cy', round(dot.y * HEIGHT));
    }
    while (visuals.length > dots.length) {
      const spare = visuals.pop();
      spare.line.remove();
      spare.circle.remove();
    }
  }

  function playbackUI() {
    fields.play.setAttribute('aria-pressed', String(playing));
    fields.play.textContent = playing ? 'Pause playground' : 'Play playground';
    fields.step.disabled = playing;
  }

  function schedule(owner) {
    ticket = env.requestAnimationFrame(now => onFrame(now, owner));
  }

  function onFrame(now, owner) {
    // A retired callback cannot clear the current ticket, reuse the new clock
    // or schedule extra frames if the learner has already reset and resumed.
    if (!playing || owner !== frameOwner) return;
    ticket = null;
    if (!root.isConnected || !Number.isFinite(now)) {
      pause();
      return;
    }
    if (stamp !== null) {
      const work = advanceToyClock(model, carry, (now - stamp) / 1000, history.record);
      model = work.state;
      carry = work.carry;
      if (work.advanced) render();
    }
    stamp = now;
    schedule(owner);
  }

  function pause() {
    playing = false;
    frameOwner = null;
    if (ticket !== null) env.cancelAnimationFrame(ticket);
    ticket = null;
    stamp = null;
    carry = 0;
    playbackUI();
  }

  function knobsChanged() {
    model = setToyKnobs(model, { gradient: fields.gradient.valueAsNumber, fade: fields.fade.valueAsNumber });
    render();
  }

  for (const key of controls) fields[key].disabled = false;
  for (const key of ['gradient', 'fade']) {
    fields[key].value = String(model.knobs[key]);
    fields[key].addEventListener('input', knobsChanged);
  }
  fields.play.addEventListener('click', () => {
    if (playing) {
      pause();
      fields.status.textContent = 'Playground paused.';
      return;
    }
    playing = true;
    playbackUI();
    fields.status.textContent = 'Playground running. The display updates at fixed model steps.';
    frameOwner = {};
    schedule(frameOwner);
  });
  fields.step.addEventListener('click', () => {
    if (!playing) {
      model = stepToyColony(model);
      render();
    }
  });
  fields.add.addEventListener('click', () => {
    const next = addToyMarker(model);
    if (next === model) return;
    model = next;
    render();
    fields.status.textContent = String(model.dots.length) + ' model markers on the board.';
  });
  fields.seed.value = String(model.seed);
  fields.seed.addEventListener('input', () => {
    fields.seed.setAttribute('aria-invalid', String(parseToySeed(fields.seed.value) === null));
  });
  fields.reset.addEventListener('click', () => {
    const reset = resetToyColony(model, fields.seed.value);
    if (reset === null) {
      fields.seed.setAttribute('aria-invalid', 'true');
      fields.status.textContent = 'Enter a whole-number seed from 0 to 4294967295. The board was not reset.';
      return;
    }
    pause();
    model = reset;
    fields.seed.value = String(model.seed);
    fields.seed.removeAttribute('aria-invalid');
    history = createToyHistory();
    render();
    fields.status.textContent = 'Playground reset with seed ' + model.seed + '. Your slider settings were kept. The stage notebook is unchanged.';
  });
  env.addEventListener?.('pagehide', pause);

  // Keep the visual anchor and the toy's target in agreement.
  fields.halos.setAttribute('transform', 'translate(' + round(GOAL_X * WIDTH) + ' ' + round(GOAL_Y * HEIGHT) + ')');
  render();
  playbackUI();
  return { pause };
}

if (typeof document !== 'undefined') {
  mountColonyPlayground(document.querySelector('[data-colony-playground]'));
  mountNotebook(document);
  mountFieldGuide(document);
}
