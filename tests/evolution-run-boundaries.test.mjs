import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parse } from 'parse5';
import { createNotebook, mountNotebook, STAGE_RUN_NOTICES } from '../src/evolution-notebook.mjs';
import { mountColonyPlayground } from '../src/evolution-playground-ui.mjs';

class Element {
  attrs = new Map();
  handlers = new Map();
  children = [];
  textContent = '';
  value = '';
  valueAsNumber = 0;
  dataset = {};
  style = {};
  isConnected = true;
  disabled = true;
  addEventListener(name, callback) { this.handlers.set(name,callback); }
  removeEventListener(name) { this.handlers.delete(name); }
  emit(name) { this.handlers.get(name)?.(); }
  setAttribute(key, value) { this.attrs.set(key,String(value)); }
  getAttribute(key) { return this.attrs.get(key) ?? null; }
  removeAttribute(key) { this.attrs.delete(key); }
  append(node) { this.children.push(node);node.parent = this; }
  remove() { this.parent.children = this.parent.children.filter(n => n !== this); }
  contains(node) { return this.children.includes(node); }
}
const FRAME_FIELDS = ['generation','tick-count','active-cell','cell-count'];
const frame = (generation,tick=3*generation,specimen=generation+1,total=generation+1) =>
  ({generation,tick,specimen,total});
const tree = parse(readFileSync(new URL('../evolution.html',import.meta.url),'utf8'));
function* nodes(node) {
  for(const child of node.childNodes ?? []) {
    yield child;
    yield* nodes(child);
  }
}
const ids = Array.from(nodes(tree)).map(n=>n.attrs?.find(a=>a.name==='id')?.value).filter(Boolean);
function fixture(search='') {
  const elements = new Map(ids.map(id=>[id,new Element()]));
  const doc = {getElementById: id=>elements.get(id), createElementNS: ()=>new Element()};
  const root=new Element();
  root.ownerDocument=doc;
  root.querySelector=selector=>doc.getElementById(selector.slice(1));
  const queues=[], callbacks=new Map();
  let serial=0;
  const env = {
    location: {search},
    MutationObserver: class {
      constructor(callback) { this.callback=callback; this.targets=[]; queues.push(this); }
      observe(target) { this.targets.push(target); }
      disconnect() { this.targets=[]; }
    },
    requestAnimationFrame(callback) { callbacks.set(++serial,callback); return serial; },
    cancelAnimationFrame(id) { callbacks.delete(id); },
  };
  function setFrame(data) {
    for (const [i,val] of ['generation','tick','specimen','total'].map(k=>data[k]).entries())
      elements.get(FRAME_FIELDS[i]).textContent=String(val);
  }
  const f={el:id=>doc.getElementById(id),startNotebook:()=>mountNotebook(doc,env),startToy:()=>mountColonyPlayground(root,env),
    callbacks,queues,setFrame,
    status(message,{textNode=false}={}) {
      const target=doc.getElementById('feedback');target.textContent=message;
      if (!textNode) return {target};
      const child = new Element();target.append(child);
      return {target:child};
    },
    changes(...records) { queues[0]?.callback(records); },
    playFrame(id, now) {
      const cb=callbacks.get(id);assert.equal(typeof cb,'function');callbacks.delete(id);cb(now);
    }};
  f.setFrame(frame(0));
  return f;
}
function show(f,data) {
  f.setFrame(data);
  f.changes({target:f.el('tick-count')},{target:f.el('generation')});
}
function pin(f,idx) {
  const p=f.el('notebook-generation');p.valueAsNumber=idx;p.emit('input');
}

test('a real run boundary clears a pinned identical record',()=>{
  const note=createNotebook(), s=frame(0);
  assert.equal(note.observe(s),true);
  assert.equal(note.select(0),true);
  assert.equal(note.view().following,false);
  assert.equal(note.startRun(s),true);
  assert.equal(note.view().size,1);
  assert.equal(note.view().following,true);
  assert.deepEqual(note.view().sample,s);
});

test('run reset is atomic when its incoming readout is invalid',()=>{
  const note=createNotebook();note.observe(frame(0));note.observe(frame(1));note.select(0);
  const before=note.view();assert.equal(note.startRun({...frame(2),total:0}),false);
  assert.deepEqual(note.view(),before);
});

test('the exact carried stage code writes every observed reset exit',()=>{
  const source=readFileSync(new URL('../cell_stage_demo.js',import.meta.url),'utf8');
  for(const status of STAGE_RUN_NOTICES) assert.ok(source.includes("say('"+status+"')"));
  assert.equal(new Set(STAGE_RUN_NOTICES).size,4);
});

test('typing or a rejected Apply never clears an observed run',()=>{
  const f=fixture();f.startNotebook();show(f,frame(1));pin(f,0);
  const before=f.el('notebook-reading').textContent;
  f.el('seed').value='987654321';f.el('seed').emit('input');f.el('apply').emit('click');
  f.changes(f.status('Invalid conditions'));
  const slider=f.el('notebook-generation');
  assert.equal(slider.max,'1');assert.equal(slider.value,'0');
  assert.equal(f.el('notebook-reading').textContent,before);
});

test('acknowledging a same-readout reset restores follow mode',()=>{
  const f=fixture();f.startNotebook();pin(f,0);
  assert.match(f.el('notebook-reading').textContent,/Reading a saved record/);
  f.changes(f.status(STAGE_RUN_NOTICES[0],{textNode:true}));
  assert.match(f.el('notebook-reading').textContent,/Following newest record/);
  assert.equal(f.el('notebook-generation').disabled,true);
});

test('successful Apply, import and bundled preset establish one fresh run',()=>{
  for(const i of [1,2,3]) {
    const f=fixture();f.startNotebook();show(f,frame(1));show(f,frame(2));pin(f,0);
    f.setFrame(frame(5,0,7,1));
    f.changes({target:f.el('generation')},f.status(STAGE_RUN_NOTICES[i]));
    assert.equal(f.el('notebook-generation').max,'0');
    assert.match(f.el('notebook-reading').textContent,/Generation 5: first seen at tick 0, selected specimen 7/);
    assert.match(f.el('notebook-reading').textContent,/Following newest/);
  }
});

test('an old notice on later updates is never replayed',()=>{
  const f=fixture();f.startNotebook();
  f.changes(f.status(STAGE_RUN_NOTICES[1]));show(f,frame(1));pin(f,0);show(f,frame(2));
  assert.equal(f.el('notebook-generation').max,'2');
  assert.match(f.el('notebook-reading').textContent,/Generation 0: .*Reading a saved record/);
});

test('coalesced acknowledgement waits for the first valid readout',()=>{
  const f=fixture();f.startNotebook();show(f,frame(1));pin(f,0);
  f.setFrame(frame(2,6,3,0));
  f.changes(f.status(STAGE_RUN_NOTICES[2]));
  assert.equal(f.el('notebook-generation').max,'1');
  show(f,frame(7,21,8,1));
  assert.equal(f.el('notebook-generation').max,'0');
  assert.match(f.el('notebook-reading').textContent,/Generation 7: first seen at tick 21/);
});

test('separate toy reset does not inspect or mutate the stage notebook',()=>{
  const f=fixture();f.startNotebook();f.startToy();show(f,frame(1));pin(f,0);
  const previous = f.el('notebook-reading').textContent;
  f.el('toy-step').emit('click');f.el('toy-add').emit('click');
  f.el('toy-seed').value='00555';f.el('toy-reset').emit('click');
  f.changes({target:f.el('toy-status')},{target:f.el('toy-steps')});
  assert.equal(f.el('toy-steps').textContent,'0');
  assert.equal(f.el('toy-seed').value,'555');
  assert.equal(f.el('notebook-reading').textContent,previous);
  assert.equal(f.el('notebook-generation').max,'1');
  assert.equal(f.el('generation').textContent,'1');
});

test('a retired toy callback cannot touch a resumed run clock',()=>{
  const f=fixture(), step=()=>f.el('toy-steps').textContent;
  f.startToy();
  f.el('toy-play').emit('click');
  const old=[...f.callbacks.values()][0];
  f.el('toy-seed').value='42';f.el('toy-reset').emit('click');
  assert.equal(f.callbacks.size,0);
  f.el('toy-play').emit('click');
  const first=[...f.callbacks.keys()][0];
  old(900_000);
  assert.deepEqual([...f.callbacks.keys()],[first]);assert.equal(step(),'0');
  f.playFrame(first,100);
  const second=[...f.callbacks.keys()][0];
  old(1_000_000);assert.deepEqual([...f.callbacks.keys()],[second]);assert.equal(step(),'0');
  f.playFrame(second,150);
  assert.ok(Number(step())>0);assert.equal(f.callbacks.size,1);
});

test('rejected toy seed cannot stop the active run or change the stage',()=>{
  const f=fixture();f.startNotebook();f.startToy();show(f,frame(1));pin(f,0);
  f.el('toy-play').emit('click');const [id]=f.callbacks.keys();
  f.el('toy-seed').value='1e3';f.el('toy-reset').emit('click');
  assert.deepEqual([...f.callbacks.keys()],[id]);
  assert.equal(f.el('toy-seed').getAttribute('aria-invalid'),'true');
  assert.equal(f.el('notebook-generation').value,'0');
});

test('disconnected observer ignores an already delivered notice',()=>{
  const f=fixture(),stop=f.startNotebook();show(f,frame(2));pin(f,0);
  const previous=f.el('notebook-reading').textContent;
  stop();
  f.setFrame(frame(0));
  f.changes(f.status(STAGE_RUN_NOTICES[0]));
  assert.equal(f.el('notebook-reading').textContent,previous);
  assert.equal(f.queues[0].targets.length,0);
});
