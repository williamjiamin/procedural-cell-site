/** Drawing traits only; no organism, ancestry, environment or fitness model. */
const labels = Object.freeze({ outlines: 'Closed outlines', corners: 'Corners', bands: 'Open bands' });
export const SPECIMENS = Object.freeze({
  halo: Object.freeze({ name: 'Halo', outlines: 2, corners: 0, bands: 0 }),
  facet: Object.freeze({ name: 'Facet', outlines: 1, corners: 4, bands: 0 }),
  ribbon: Object.freeze({ name: 'Ribbon', outlines: 0, corners: 0, bands: 3 }),
});
export const GLOSSARY_KEYS = Object.freeze(['trait', 'variation', 'generation', 'species']);

export function compareSpecimens(leftKey, rightKey) {
  if (typeof leftKey !== 'string' || typeof rightKey !== 'string' ||
      !Object.hasOwn(SPECIMENS, leftKey) || !Object.hasOwn(SPECIMENS, rightKey)) return null;
  const left = SPECIMENS[leftKey], right = SPECIMENS[rightKey];
  const rows = Object.entries(labels).map(([key, label]) => ({
    key, label, left: left[key], right: right[key], differs: left[key] !== right[key],
  }));
  return { left: left.name, right: right.name, rows, differenceCount: rows.filter(row => row.differs).length };
}

export function mountFieldGuide(doc) {
  const get = key => doc.getElementById(key);
  const left = get('guide-left'), right = get('guide-right'), totals = get('guide-comparison-result');
  const cells = Object.fromEntries(Object.keys(labels).map(key => [key, get('guide-result-' + key)]));
  const cleanups = [];

  if (left && right && totals && Object.values(cells).every(Boolean)) {
    const paint = () => {
      const comparison = compareSpecimens(left.value, right.value);
      if (!comparison) return;
      const moment = comparison.differenceCount === 1 ? 'trait differs' : 'traits differ';
      const summary = comparison.left + ' and ' + comparison.right + ': ' + comparison.differenceCount +
        ' of ' + comparison.rows.length + ' ' + moment + '.';
      if (totals.textContent !== summary) totals.textContent = summary;
      for (const row of comparison.rows) {
        const next = comparison.left + ' ' + row.left + '; ' + comparison.right + ' ' + row.right +
          (row.differs ? ' (different)' : ' (same)');
        if (cells[row.key].textContent !== next) cells[row.key].textContent = next;
      }
    };
    for (const input of [left, right]) {
      input.disabled = false;
      input.addEventListener('change', paint);
      cleanups.push(() => { input.disabled = true; input.removeEventListener('change', paint); });
    }
    paint();
  }

  const tips = GLOSSARY_KEYS.map(key => ({
    trigger: get('term-help-toggle-' + key), bubble: get('term-help-' + key),
  })).filter(tip => tip.trigger && tip.bubble);
  let open = null;
  const close = (focus = false) => {
    if (!open) return;
    const { trigger, bubble } = open;
    open = null;
    trigger.setAttribute('aria-expanded', 'false');
    bubble.hidden = true;
    if (focus) trigger.focus();
  };
  for (const tip of tips) {
    const toggle = () => {
      if (open === tip) return close();
      close();
      open = tip;
      tip.bubble.hidden = false;
      tip.trigger.setAttribute('aria-expanded', 'true');
    };
    const escape = event => {
      if (event.key !== 'Escape' || open !== tip) return;
      event.preventDefault();
      close(true);
    };
    tip.trigger.hidden = false;
    tip.trigger.addEventListener('click', toggle);
    tip.trigger.addEventListener('keydown', escape);
    cleanups.push(() => {
      tip.trigger.hidden = true;
      tip.trigger.removeEventListener('click', toggle);
      tip.trigger.removeEventListener('keydown', escape);
    });
  }
  return () => { close(); for (const cleanup of cleanups) cleanup(); };
}
