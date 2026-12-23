import { MAX_MARKERS } from './evolution-playground.mjs';

export const HISTORY_STEPS = 64;
const PLOT_WIDTH = 360;
const PLOT_HEIGHT = 95;
const PLOT_PAD = 4;

export function createToyHistory() {
  const samples = [];
  return {
    record({ steps, dots, concentration }) {
      const sample = {
        step: steps,
        source: concentration,
        position: dots.length ? dots.reduce((sum, dot) => sum + dot.x, 0) / dots.length : 0,
        count: dots.length / MAX_MARKERS,
      };
      if (samples.at(-1)?.step === steps) samples[samples.length - 1] = sample;
      else samples.push(sample);
      if (samples.length > HISTORY_STEPS) samples.shift();
      return sample;
    },
    plot() {
      if (!samples.length) return { source: '', position: '', count: '' };
      const first = samples[0].step;
      const last = samples.at(-1).step;
      const span = Math.max(1, last - first);
      const plot = key => samples.map(sample => {
        const x = PLOT_PAD + ((sample.step - first) / span) * (PLOT_WIDTH - 2 * PLOT_PAD);
        const y = PLOT_PAD + (1 - sample[key]) * (PLOT_HEIGHT - 2 * PLOT_PAD);
        return x.toFixed(2) + ',' + y.toFixed(2);
      }).join(' ');
      return { source: plot('source'), position: plot('position'), count: plot('count') };
    },
  };
}
