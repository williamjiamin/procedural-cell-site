import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {parse} from 'parse5';
import {createNotebook, mountNotebook, MAX_GENERATIONS} from '../src/evolution-notebook.mjs';
import {buildNotebookGlossary, VOCABULARY} from '../src/evolution-learning-metadata.mjs';
const frame = n => ({generation:n,tick:n*9,specimen:n+1,total:n+1});
test('each generation retains its first observation, even if inspected again', () => {
  const b=createNotebook(); assert.equal(b.view().size,0);
  const f=frame(3); b.observe(f); f.specimen=99; assert.equal(b.view().sample.specimen,4);
  assert.ok(!b.observe({...frame(3),tick:50,specimen:2}));assert.equal(b.view().sample.tick,27);
  assert.equal(Object.isFrozen(b.view().sample),true);
});
test('new sightings follow live; scrubbing pins a retained record until Follow newest', () => {
  const b=createNotebook(); [1,3].forEach(n=>b.observe(frame(n)));
  assert.equal(b.view().sample.generation,3); assert.equal(b.select(0),true); b.observe(frame(6));
  assert.equal(b.view().sample.generation,1); assert.equal(b.view().following,false);
  b.latest(); assert.equal(b.view().sample.generation,6); assert.equal(b.view().following,true);
});
test('64-sighting window evicts oldest; pinned record only moves after eviction', () => {
  const b=createNotebook(); for(let i=0;i<MAX_GENERATIONS;i++) b.observe(frame(i));
  b.select(1); b.observe(frame(64)); assert.equal(b.view().index,0); assert.equal(b.view().sample.generation,1);
  b.observe(frame(65)); assert.equal(b.view().index,0); assert.equal(b.view().sample.generation,2);
  assert.equal(b.view().size,64);
});
test('recalling a previously observed lower generation is not a reset; tick rewind is', () => {
  const b=createNotebook(); [1,2].forEach(n=>b.observe(frame(n)));
  assert.equal(b.observe({...frame(1),tick:25}),false); assert.equal(b.view().size,2);
  b.select(0); assert.ok(b.observe({...frame(9),tick:0,total:1})); assert.equal(b.view().size,1);
  assert.equal(b.view().sample.generation,9);assert.equal(b.view().following,true);
});
test('an imported sole specimen at tick zero starts a distinct run without a clock advance', () => {
  const b=createNotebook(); b.observe({...frame(2),tick:0,total:1}); b.observe({...frame(5),tick:0,total:1});
  assert.equal(b.view().size,1); assert.equal(b.view().sample.generation,5);
});
test('invalid readouts and invalid range inputs never corrupt the notebook', () => {
  const b=createNotebook(); b.observe(frame(0));const start=b.view();
  for (const key of Object.keys(frame(0))) for(const value of [-1,.1,null,Infinity,NaN,'7',Number.MAX_SAFE_INTEGER+1]) {
    assert.equal(b.observe({...frame(0),[key]:value}),false);
  }
  for(const index of [NaN,-1,1,.4,'0']) assert.equal(b.select(index),false);
  assert.deepEqual(b.view(),start);
});
const html=parse(readFileSync(new URL('../evolution.html',import.meta.url),'utf8'));
const walk = function* (n) {yield n; for(const c of n.childNodes??[]) yield* walk(c);};
const all=[...walk(html)], att=(n,k)=>n?.attrs?.find(a=>a.name===k)?.value;
const byId=id=>all.find(n=>att(n,'id')===id);
const content=n=>(n.childNodes??[]).map(c=>c.value??content(c)).join('').trim();
test('visible term/definition pairs have the same anchors and text as the structured glossary', () => {
  const script=byId('notebook-terms-json'), meta=JSON.parse(content(script)); assert.equal(att(script,'type'),'application/ld+json');
  assert.deepEqual(meta,buildNotebookGlossary()); assert.equal(meta['@type'],'DefinedTermSet');
  assert.equal(content(byId(new URL(meta['@id']).hash.slice(1))),meta.name);
  assert.equal(meta.hasDefinedTerm.length,VOCABULARY.length);
  for (const t of meta.hasDefinedTerm) {
    const term=byId(new URL(t['@id']).hash.slice(1)); assert.equal(term.tagName,'dt');
    assert.equal(content(term),t.name);assert.equal(content(term.parentNode.childNodes.find(n=>n.tagName==='dd')),t.description);
  }
});
test('native, text-labelled species disclosures and generation control are usable without color', () => {
  const cards=all.filter(n=>n.tagName==='details');
  assert.equal(cards.length,3);
  for(const c of cards) {
    const summary=c.childNodes.find(n=>n.tagName==='summary'); assert.match(content(summary),/Halo: ringed edge|Facet: four corners|Ribbon: wavy bands/);
    assert.equal(att(summary.childNodes.find(n=>n.tagName==='span'),'aria-hidden'),'true'); assert.ok(content(c).length>60);
  }
  assert.equal(att(byId('notebook-generation'),'type'),'range');
  assert.ok(all.some(n=>n.tagName==='label'&&att(n,'for')==='notebook-generation'));
  assert.equal(byId(att(byId('notebook-generation'),'aria-describedby')).tagName,'p');
});
function fixture(search='') {
  const keys=['notebook-generation','notebook-reading','notebook-latest','generation','tick-count','active-cell','cell-count'];
  const items=new Map(keys.map(k=>[k,{textContent:'',attrs:new Map(),events:new Map(),
    setAttribute(k,v){this.attrs.set(k,v);},addEventListener(k,fn){this.events.set(k,fn);},removeEventListener(k){this.events.delete(k);}}]));
  const el=k=>items.get(k), put=({generation,tick,specimen,total})=>{
    for(const [key,val] of [['generation',generation],['tick-count',tick],['active-cell',specimen],['cell-count',total]])el(key).textContent=String(val);
  }; put(frame(0));
  const slot={targets:[]}; const env={location:{search},MutationObserver:class {
    constructor(fn){slot.notify=fn;} observe(n){slot.targets.push(n);} disconnect(){slot.targets=[];}
  }};
  return {slot,el,put,mount:()=>mountNotebook({getElementById:el},env)};
}
test('mounted observer scrubs readouts without changing stage, and disconnects cleanly', () => {
  const f=fixture(); const stop=f.mount(), pick=f.el('notebook-generation'), reading=f.el('notebook-reading');
  assert.equal(pick.disabled,true);assert.equal(f.slot.targets.length,4); f.put(frame(1)); f.slot.notify();
  assert.equal(pick.disabled,false);assert.match(reading.textContent,/Generation 1: first seen at tick 9/);
  pick.valueAsNumber=0;pick.events.get('input')();assert.match(reading.textContent,/Generation 0:/);
  assert.equal(f.el('generation').textContent,'1'); f.put(frame(3));f.slot.notify();assert.equal(pick.value,'0');
  f.el('notebook-latest').events.get('click')();assert.equal(pick.attrs.get('aria-valuetext'),'Generation 3, record 3 of 3');
  assert.equal(f.el('notebook-latest').disabled,true); stop(); assert.equal(f.slot.targets.length,0);assert.equal(pick.events.size,0);
});
test('kill switch prevents observation and event listeners', () => {
  const f=fixture('?cell_stage_kill=1');assert.equal(f.mount(),null);assert.equal(f.slot.targets.length,0);assert.equal(f.el('notebook-generation').events.size,0);
});
