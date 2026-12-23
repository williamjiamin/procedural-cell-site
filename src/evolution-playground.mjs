/** Dimensionless classroom marker game. No organisms or experimental inputs. */
export const TICK = 1 / 60;
export const MIN_DT = 1 / 240;
export const MAX_DT = 0.05;
export const MAX_CATCHUP_TICKS = 8;
export const MAX_MARKERS = 24;
export const DEFAULT_SEED = 419;
export const DEFAULT_KNOBS = Object.freeze({ gradient: 0.50, fade: 0.22 });
export const GOAL_X = 0.80;
export const GOAL_Y = 0.50;

const NEAR_ZERO = 1e-12;
const START_MARKERS = 8;
const UINT32_MAX = 0xffffffff;

// A seed is only a stable initial layout selector for this classroom board.
export function parseToySeed(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 10 || /[^0-9]/.test(value)) return null;
  const seed = Number(value);
  return seed <= UINT32_MAX ? seed : null;
}

export function resetToyColony(state, seedText) {
  const seed = parseToySeed(seedText);
  return seed === null ? null : createToyColony(seed, state.knobs);
}

function fraction(value, fallback = 0) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(1, Math.max(0, value))
    : fallback;
}

function boundedSeed(value) {
  return Number.isSafeInteger(value) && value >= 0 && value <= UINT32_MAX
    ? value >>> 0
    : DEFAULT_SEED;
}

// Reproducible visual variation; not a security or sampling primitive.
function sequence(seed) {
  return (Math.imul(seed, 1664525) + 1013904223) >>> 0;
}

function marker(seed, id) {
  const a = sequence(seed);
  const b = sequence(a);
  const fromX = 0.12 + (a / 0x100000000) * 0.22;
  const fromY = 0.13 + (b / 0x100000000) * 0.74;
  return {
    next: b,
    dot: { id, x: fromX, y: fromY, fromX, fromY, lane: 0.30 + fromY * 0.40 },
  };
}

export function createToyColony(seed = DEFAULT_SEED, knobs = DEFAULT_KNOBS) {
  const rootSeed = boundedSeed(seed);
  let next = rootSeed;
  const dots = [];
  for (let id = 1; id <= START_MARKERS; id += 1) {
    const { dot, next: after } = marker(next, id);
    dots.push(dot);
    next = after;
  }
  return {
    seed: rootSeed, next, dots, steps: 0, concentration: 1,
    knobs: { gradient: fraction(knobs?.gradient, DEFAULT_KNOBS.gradient), fade: fraction(knobs?.fade, DEFAULT_KNOBS.fade) },
  };
}

export function setToyKnobs(state, knobs) {
  const next = {
    gradient: fraction(knobs?.gradient, state.knobs.gradient),
    fade: fraction(knobs?.fade, state.knobs.fade),
  };
  if (next.gradient === state.knobs.gradient && next.fade === state.knobs.fade) return state;
  return { ...state, knobs: next };
}

export function addToyMarker(state) {
  if (state.dots.length >= MAX_MARKERS) return state;
  const { dot, next } = marker(state.next, state.dots.length + 1);
  return { ...state, next, dots: [...state.dots, dot] };
}

export function validToyDelta(dt) {
  if (typeof dt !== 'number' || !Number.isFinite(dt) || dt <= 0) return null;
  return Math.min(MAX_DT, Math.max(MIN_DT, dt));
}

export function toyConcentrationAt(state, x, y) {
  if (![x, y].every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) return 0;
  const distance = Math.hypot(x - GOAL_X, y - GOAL_Y);
  return fraction(state.concentration) * Math.max(0, 1 - distance / 0.8);
}

export function stepToyColony(state, dt = TICK) {
  const delta = validToyDelta(dt);
  if (delta === null || state.steps >= Number.MAX_SAFE_INTEGER) return state;
  // Fade one painted scalar, not a reaction, growth, or reproduction model.
  const fade = fraction(state.knobs.fade, DEFAULT_KNOBS.fade);
  const gradient = fraction(state.knobs.gradient, DEFAULT_KNOBS.gradient);
  const concentration = fraction(state.concentration) * (1 - fade * delta);
  const blend = gradient * concentration * delta * 2.4;
  const dots = blend === 0 ? state.dots : state.dots.map(dot => ({
    ...dot,
    x: dot.x + (GOAL_X - dot.x) * blend,
    y: dot.y + (dot.lane - dot.y) * blend,
  }));
  return { ...state, dots, concentration, steps: state.steps + 1 };
}

/** Consume an elapsed wall interval in fixed toy ticks; discard long-tab backlog. */
export function advanceToyClock(state, carry, elapsed, afterTick) {
  const clean = typeof carry === 'number' && Number.isFinite(carry) && carry >= 0 && carry < TICK ? carry : 0;
  if (typeof elapsed !== 'number' || !Number.isFinite(elapsed) || elapsed <= 0) {
    return { state, carry: clean, advanced: 0 };
  }
  const total = clean + Math.min(TICK * MAX_CATCHUP_TICKS, elapsed);
  const wanted = Math.min(MAX_CATCHUP_TICKS, Math.floor((total + NEAR_ZERO) / TICK));
  let current = state;
  for (let i = 0; i < wanted; i += 1) {
    const next = stepToyColony(current, TICK);
    if (next === current) break;
    current = next;
    afterTick?.(current);
  }
  return {
    state: current,
    carry: Math.max(0, total - wanted * TICK),
    advanced: current.steps - state.steps,
  };
}
