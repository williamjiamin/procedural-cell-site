import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {parse} from 'parse5';
import {compareSpecimens, GLOSSARY_KEYS, mountFieldGuide, SPECIMENS} from '../src/evolution-field-guide.mjs';

const cases = [
  ['halo', 'halo', 0], ['halo', 'facet', 2], ['halo', 'ribbon', 2],
  ['facet', 'halo', 2], ['facet', 'facet', 0], ['facet', 'ribbon', 3],
  ['ribbon', 'halo', 2], ['ribbon', 'facet', 3], ['ribbon', 'ribbon', 0],
];
for (const [a,b,n] of cases) {
  test('comparison ' + a + ' / ' + b, () => {
    const pair = compareSpecimens(a,b);
    assert.equal(pair.differenceCount,n);
    assert.deepEqual(pair.rows.map(row => row.key), ['outlines','corners','bands']);
    assert.ok(pair.rows.every(row => Number.isInteger(row.left) && Number.isInteger(row.right)));
    const reversed = compareSpecimens(b,a);
    assert.deepEqual(pair.rows.map(row => row.left), reversed.rows.map(row => row.right));
    assert.deepEqual(pair.rows.map(row => row.right), reversed.rows.map(row => row.left));
    assert.equal(Object.isFrozen(SPECIMENS[a]),true);
  });
}

test('unknown, inherited and non-string IDs are rejected', () => {
  for (const id of ['constructor','__proto__','toString','HALO','','bird',null,{}]) {
    assert.equal(compareSpecimens(id,'halo'),null);
    assert.equal(compareSpecimens('halo',id),null);
  }
});

const html=parse(readFileSync(new URL('../evolution.html',import.meta.url),'utf8'));
const walk=function* (n){yield n;for(const child of n.childNodes??[]) yield* walk(child);};
const nodes=[...walk(html)];
const attr=(n,key)=>n.attrs?.find(a=>a.name===key)?.value;
const byId=id=>nodes.find(n=>attr(n,'id')===id);
const content=n=>(n.childNodes??[]).map(x=>x.value??content(x)).join('').trim();

test('both choices are labeled, the status matches the default, all IDs are unique', () => {
  const ids=nodes.map(n=>attr(n,'id')).filter(Boolean);
  assert.equal(new Set(ids).size,ids.length);
  for(const [side, defaultKey] of [['left','halo'],['right','facet']]) {
    const select=byId('guide-'+side), label=nodes.find(n=>attr(n,'for')==='guide-'+side);
    assert.equal(label.tagName,'label');
    assert.equal(select.tagName,'select');
    assert.equal(attr(select,'disabled'),'');
    const options=select.childNodes.filter(n=>n.tagName==='option');
    assert.deepEqual(options.map(n=>attr(n,'value')),Object.keys(SPECIMENS));
    assert.equal(attr(options.find(n=>attr(n,'selected')===''),'value'),defaultKey);
  }
  assert.equal(attr(byId('guide-comparison-result'),'role'),'status');
  const comparison=compareSpecimens('halo','facet');
  assert.equal(content(byId('guide-comparison-result')), 'Halo and Facet: ' + comparison.differenceCount + ' of 3 traits differ.');
  for(const row of comparison.rows) {
    assert.equal(content(byId('guide-result-'+row.key)), 'Halo '+row.left+'; Facet '+row.right+(row.differs?' (different)':' (same)'));
  }
});

test('glossary controls have matching text, state and exact aria-controls IDs', () => {
  const ld=JSON.parse(content(byId('notebook-terms-json')));
  const terms=ld.hasDefinedTerm.map(t=>t.name.toLowerCase());
  assert.deepEqual(terms,GLOSSARY_KEYS);
  for(const key of GLOSSARY_KEYS) {
    const t=byId('term-help-toggle-'+key);
    assert.equal(t.tagName,'button');
    assert.equal(attr(t,'aria-expanded'),'false');
    assert.equal(attr(t,'hidden'),'');
    assert.match(content(t),/ example$/);
    const target=byId(attr(t,'aria-controls'));
    assert.equal(attr(target,'hidden'),'');
    assert.ok(content(target).length>20);
  }
});

function fixture() {
  const shadows = new Map();
  const field = key => shadows.get(key);
  const make = (key, values={}) => shadows.set(key,{
    hidden:true, disabled:true, attrs:new Map(), calls:new Map(), focusCalls:0,
    focus(){this.focusCalls++;},
    setAttribute(name,value){this.attrs.set(name,value);},
    addEventListener(name,handler){this.calls.set(name,handler);},
    removeEventListener(name){this.calls.delete(name);}, ...values,
  });
  make('guide-left',{value:'halo'});make('guide-right',{value:'facet'});
  make('guide-comparison-result');
  for(const key of ['outlines','corners','bands'])make('guide-result-'+key);
  for(const key of GLOSSARY_KEYS) {
    make('term-help-toggle-'+key,{attrs:new Map([['aria-expanded','false']])});
    make('term-help-'+key);
  }
  return {field, mount:()=>mountFieldGuide({getElementById:field})};
}

test('changing either selection refreshes text without assuming difference', () => {
  const f=fixture();
  const clean=f.mount(), left=f.field('guide-left'),right=f.field('guide-right');
  assert.equal(left.disabled,false);
  assert.equal(right.disabled,false);
  right.value='ribbon';
  right.calls.get('change')();
  assert.equal(f.field('guide-result-bands').textContent,'Halo 0; Ribbon 3 (different)');
  left.value='ribbon';left.calls.get('change')();
  assert.equal(f.field('guide-comparison-result').textContent,'Ribbon and Ribbon: 0 of 3 traits differ.');
  left.value='constructor';left.calls.get('change')();
  assert.equal(f.field('guide-comparison-result').textContent,'Ribbon and Ribbon: 0 of 3 traits differ.');
  clean();
  assert.equal(left.calls.size,0);
});

test('glossary only opens the chosen example; Escape closes and restores focus', () => {
  const f=fixture();
  const clean=f.mount(), a=f.field('term-help-toggle-trait'), b=f.field('term-help-toggle-species');
  assert.equal(a.hidden,false);
  a.calls.get('click')();
  assert.equal(a.attrs.get('aria-expanded'),'true');
  assert.equal(f.field('term-help-trait').hidden,false);
  b.calls.get('click')();
  assert.equal(a.attrs.get('aria-expanded'),'false');
  assert.equal(f.field('term-help-trait').hidden,true);
  let prevented=false;
  b.calls.get('keydown')({key:'Escape',preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.equal(b.focusCalls,1);
  assert.equal(f.field('term-help-species').hidden,true);
  b.calls.get('click')();
  b.calls.get('click')();
  assert.equal(b.attrs.get('aria-expanded'),'false');
  b.calls.get('click')();
  clean();
  assert.equal(b.hidden,true);
  assert.equal(b.calls.size,0);
  assert.equal(f.field('term-help-species').hidden,true);
});

test('missing controls do not disable the rest of the page', () => {
  assert.doesNotThrow(mountFieldGuide({getElementById:()=>null}));
});
