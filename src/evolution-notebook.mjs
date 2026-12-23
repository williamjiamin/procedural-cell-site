// The notebook only observes the existing page's displayed integers. It never writes simulation state.
export const MAX_GENERATIONS = 64;
export const STAGE_RUN_NOTICES = Object.freeze([
  'Reference conditions restored from the current preset.',
  'Conditions applied: this starts a new seeded evolution trace.',
  'Local preset loaded and validated. No file was uploaded.',
  'Local EV1 contract preset loaded; no external service was contacted.',
]);

const validFrame = frame => frame && ['generation', 'tick', 'specimen', 'total'].every(key =>
  Number.isSafeInteger(frame[key]) && frame[key] >= (['specimen', 'total'].includes(key) ? 1 : 0));

export function createNotebook() {
  let rows = [], current = null, following = true, lastTick = -1;
  const clear = () => { rows = []; current = null; following = true; lastTick = -1; };
  const observe = frame => {
    if (!validFrame(frame)) return false;
    let changed = false;
    // A tick rewind or change of the sole starting specimen means a new run.
    if (frame.tick < lastTick || (frame.tick === 0 && frame.total === 1 && rows.length &&
      (rows.length > 1 || rows[0].specimen !== frame.specimen || rows[0].generation !== frame.generation))) {
      clear(); changed = true;
    }
    lastTick = frame.tick;
    if (rows.some(row => row.generation === frame.generation)) return changed;
    rows.push(Object.freeze({generation: frame.generation, tick: frame.tick, specimen: frame.specimen, total: frame.total}));
    if (rows.length > MAX_GENERATIONS) rows.shift();
    if (following) current = rows.at(-1);
    else if (!rows.includes(current)) current = rows[0];
    return true;
  };
  return {
    observe,
    startRun(frame) {
      if (!validFrame(frame)) return false;
      // A confirmed reset is distinct even if every displayed value is identical.
      clear();
      return observe(frame);
    },
    select(index) {
      if (!Number.isInteger(index) || index < 0 || index >= rows.length) return false;
      current = rows[index]; following = false; return true;
    },
    latest() { current = rows.at(-1) ?? null; following = true; },
    view() { return {size:rows.length, index:rows.indexOf(current), following, sample:current}; },
  };
}

export function mountNotebook(doc, runtime = globalThis) {
  const get = key => doc.getElementById(key);
  const picker = get('notebook-generation'), output = get('notebook-reading'), latest = get('notebook-latest');
  const sources = ['generation', 'tick-count', 'active-cell', 'cell-count'].map(get);
  const feedback = get('feedback');
  if (!picker || !output || !latest || !sources.every(Boolean) || typeof runtime.MutationObserver !== 'function' ||
      new URLSearchParams(runtime.location?.search ?? '').get('cell_stage_kill') === '1') return null;
  const book = createNotebook();
  let observing = true, pendingStart = false;
  const paint = () => {
    const {size,index,following,sample} = book.view();
    picker.disabled = size < 2; latest.disabled = !size || following;
    if (!sample) return;
    picker.max = String(size - 1); picker.value = String(index);
    picker.setAttribute('aria-valuetext', 'Generation ' + sample.generation + ', record ' + (index + 1) + ' of ' + size);
    output.textContent = 'Generation ' + sample.generation + ': first seen at tick ' + sample.tick +
      ', selected specimen ' + sample.specimen + ', ' + sample.total + (sample.total === 1 ? ' marker' : ' markers') +
      ' on the stage. ' + (following ? 'Following newest record.' : 'Reading a saved record.');
  };
  const readInteger = el => {
    const s = el.textContent.trim();
    return /^(?:0|[1-9][0-9]*)$/.test(s) ? Number(s) : NaN;
  };
  const capture = (mutations = []) => {
    if (!observing) return;
    // Read only the stage's confirmed status writes. Never infer a commit from
    // a typed seed, an Apply click, or a lingering status on a later DOM update.
    const wroteStageFeedback = feedback && mutations.some(({ target }) =>
      target === feedback || feedback.contains?.(target));
    if (wroteStageFeedback) {
      pendingStart ||= STAGE_RUN_NOTICES.includes(feedback.textContent.trim());
    }
    const [generation,tick,specimen,total] = sources.map(readInteger);
    const frame = {generation,tick,specimen,total};
    if (pendingStart) {
      if (book.startRun(frame)) { pendingStart = false; paint(); }
      return;
    }
    if (book.observe(frame)) paint();
  };
  const onPick = () => { if (book.select(picker.valueAsNumber)) paint(); };
  const onLatest = () => { book.latest(); paint(); };
  const observer = new runtime.MutationObserver(capture);
  const observerOptions = {childList:true, characterData:true, subtree:true};
  for (const node of sources) observer.observe(node, observerOptions);
  if (feedback) observer.observe(feedback, observerOptions);
  picker.addEventListener('input', onPick); latest.addEventListener('click', onLatest); capture();
  return () => {
    observing = false;
    observer.disconnect();
    picker.removeEventListener('input', onPick);
    latest.removeEventListener('click', onLatest);
  };
}
