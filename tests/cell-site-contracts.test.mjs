import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  ACTUATOR_JOINT_LIMITS, ARCH_ORDERS, computeChiaroscuroPlane, evaluateOrderBay,
  solveCutawayPose, solveRelativeLuminanceContrast,
} from "../arch_actuator_lab.mjs";
import { evaluateGyroidSdf, evaluateGyroidWithNormalAndAo } from "../chemotaxis_curl_gyroid.mjs";

const readDocument=(name)=>JSON.parse(readFileSync(new URL("../interop/cell_stage/"+name,import.meta.url),"utf8"));
const schema=readDocument("evolution_preset.schema.json");
const preset=readDocument("presets/reference_evolution.v1.json");
const near=(a,b,eps=1e-6)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=eps;
const keys=(object)=>Object.keys(object).sort();

function matchesPrimitiveContract(value, rules) {
  if (Object.hasOwn(rules,"const")) return Object.is(value,rules.const);
  if (rules.type==="object") return !!value && typeof value==="object" && !Array.isArray(value);
  if (rules.type==="integer" && !Number.isSafeInteger(value)) return false;
  if ((rules.type==="number" || rules.type==="integer") && Number.isFinite(value)) {
    return (rules.minimum===undefined||value>=rules.minimum) && (rules.maximum===undefined||value<=rules.maximum);
  }
  return false;
}
function matchesEnvelope(value) {
  if (!value || typeof value!=="object" || Array.isArray(value)) return false;
  if (schema.required.some((member)=>!Object.hasOwn(value,member))) return false;
  if (schema.additionalProperties===false && keys(value).some((member)=>!Object.hasOwn(schema.properties,member))) return false;
  return Object.entries(schema.properties).every(([member,rule])=>matchesPrimitiveContract(value[member],rule));
}

test("virtual cutaway baseline is stable with finite endpoints",()=>{
  const neutral=solveCutawayPose([0,0,0,0,0,0]);
  assert.equal(neutral.endEffectorM.length,3);
  assert.ok(neutral.endEffectorM.every(Number.isFinite));
  assert.ok(Number.isFinite(neutral.radialReachM));
  assert.deepEqual(neutral,solveCutawayPose([0,0,0,0,0,0]));
});
test("virtual cutaway display clamps each angle and rejects invalid arity and nonfinite inputs",()=>{
  const positive=solveCutawayPose(Array(6).fill(Number.MAX_VALUE));
  const negative=solveCutawayPose(Array(6).fill(-Number.MAX_VALUE));
  for(const {name,minDeg,maxDeg} of ACTUATOR_JOINT_LIMITS){
    assert.equal(positive.clamped[name],maxDeg);
    assert.equal(negative.clamped[name],minDeg);
  }
  assert.ok(positive.endEffectorM.every(Number.isFinite));
  assert.ok(negative.endEffectorM.every(Number.isFinite));
  for(const bad of [null,[],[0,0,0,NaN,0,0],[0,0,0,Infinity,0,0]]) assert.throws(()=>solveCutawayPose(bad));
});
test("every authored virtual bay produces a finite deterministic layout summary",()=>{
  for(const name of keys(ARCH_ORDERS)){
    const row=evaluateOrderBay(name);
    assert.equal(row.order,ARCH_ORDERS[name].key);
    for(const scalar of ["apertureWidthM","apertureHeightM","horizontalThrustKn","lodReductionPct"]) assert.ok(Number.isFinite(row[scalar]),name+"/"+scalar);
    assert.equal(typeof row.clearsPrism,"boolean");
    assert.deepEqual(row,evaluateOrderBay(name));
  }
});
test("virtual bay refuses unknown orders, zero, NaN, infinities and derived display overflow",()=>{
  const [name]=keys(ARCH_ORDERS);
  assert.throws(()=>evaluateOrderBay("not-an-authored-order"));
  for(const field of ["scaleFactor","entityWidthM","entityHeightM","roofLoadKnPerM"]) {
    for(const value of [0,NaN,Infinity,-Infinity]) assert.throws(()=>evaluateOrderBay(name,{[field]:value}));
  }
  assert.throws(()=>evaluateOrderBay(name,{scaleFactor:Number.MAX_VALUE}));
  assert.throws(()=>evaluateOrderBay(name,{scaleFactor:Number.MIN_VALUE}));
});
test("lighting retains its neutral, tangent, and legacy ambient values",()=>{
  assert.equal(computeChiaroscuroPlane(0,0),1);
  assert.equal(computeChiaroscuroPlane(90,0),0.16);
  assert.equal(computeChiaroscuroPlane(180,0,0.23),0.23);
  assert.equal(computeChiaroscuroPlane(25,385),1);
});
test("lighting rejects nonfinite inputs and remains bounded for extreme finite rotations",()=>{
  for(const bad of [NaN,Infinity,-Infinity]) {
    assert.throws(()=>computeChiaroscuroPlane(bad,0));
    assert.throws(()=>computeChiaroscuroPlane(0,bad));
    assert.throws(()=>computeChiaroscuroPlane(0,0,bad));
  }
  const high=Number.MAX_VALUE;
  const bounded=computeChiaroscuroPlane(high,-high,0.4);
  assert.ok(bounded>=0.4&&bounded<=1);
  assert.equal(bounded,computeChiaroscuroPlane(high%360,(-high)%360,0.4));
  assert.equal(computeChiaroscuroPlane(180,0,-4),0);
  assert.equal(computeChiaroscuroPlane(180,0,10),1);
});
test("contrast preserves symmetric relative display ratios",()=>{
  assert.equal(solveRelativeLuminanceContrast(0,1),21);
  assert.equal(solveRelativeLuminanceContrast(1,0),21);
  assert.equal(solveRelativeLuminanceContrast(0.3,0.3),1);
  assert.equal(solveRelativeLuminanceContrast(0.25,0.75),2.667);
});
test("contrast stays finite at display extremes and does not turn unknown numbers into evidence",()=>{
  assert.equal(solveRelativeLuminanceContrast(-4,Number.MAX_VALUE),21);
  for(const bad of [NaN,Infinity,-Infinity]){
    assert.throws(()=>solveRelativeLuminanceContrast(bad,0));
    assert.throws(()=>solveRelativeLuminanceContrast(0,bad));
  }
});
test("static gyroid scalar and normal readouts are deterministic across independent rendering seeds",()=>{
  let different=0, count=0;
  for(let x=-3;x<=3;x++) for(let y=-2;y<=2;y++) for(let z=-2;z<=2;z++){
    const point=[x/4,y/3,z/5];
    const a=evaluateGyroidWithNormalAndAo(point,42,0.16);
    const b=evaluateGyroidWithNormalAndAo(point,123,0.16);
    assert.deepEqual(a,evaluateGyroidWithNormalAndAo(point,42,0.16));
    assert.equal(a.sdf,evaluateGyroidSdf(point,42,0.16));
    assert.ok(Number.isFinite(a.sdf) && a.normal.every(Number.isFinite));
    const n=Math.hypot(...a.normal);
    assert.ok(near(n,1,1e-5)||near(n,0));
    assert.ok(a.ao>=0&&a.ao<=1);
    assert.ok(a.sssTransmittance>=0&&a.sssTransmittance<=1);
    assert.ok(a.glowIntensity>=0&&a.glowIntensity<=1);
    if(a.sdf!==b.sdf)different++;
    count++;
  }
  assert.equal(count,175);
  assert.ok(different>150);
});
test("static gyroid finite-difference gradient converges on a rendering point",()=>{
  const p=[0.14,0.46,-0.27];
  const f=(pos)=>evaluateGyroidSdf(pos,23,0.04);
  const grad=(eps)=>p.map((_,i)=>{
    const left=[...p],right=[...p];
    left[i]-=eps;right[i]+=eps;
    return (f(right)-f(left))/(2*eps);
  });
  const fine=grad(0.0001);
  const coarse=grad(0.001);
  const broad=grad(0.01);
  const dist=(a,b)=>Math.hypot(...a.map((x,i)=>x-b[i]));
  assert.ok(fine.every(Number.isFinite));
  assert.ok(dist(coarse,fine)<dist(broad,fine));
  const normal=evaluateGyroidWithNormalAndAo(p,23,0.04).normal;
  const magnitude=Math.hypot(...fine);
  assert.ok(dist(normal,fine.map(x=>x/magnitude))<0.002);
});
test("existing interop preset envelope matches its exact authored version and closed field list",()=>{
  assert.equal(schema.additionalProperties,false);
  assert.deepEqual([...new Set(schema.required)].sort(),keys(schema.properties));
  assert.equal(schema.required.length,keys(schema.properties).length);
  assert.ok(matchesEnvelope(preset));
  for(const member of schema.required) {
    const copy={...preset};delete copy[member];
    assert.equal(matchesEnvelope(copy),false);
  }
  for(const candidate of [null,[],1,{...preset,unregistered:"test"},{...preset,schema:"unknown.v0"},{...preset,kernel:"unknown"}])
    assert.equal(matchesEnvelope(candidate),false);
});
test("interop timing and seed validation apply authored numeric wire bounds, not simulated evolution",()=>{
  const {minimum,maximum}=schema.properties.dt_s;
  for(const dt_s of [minimum, maximum, (minimum+maximum)/2])
    assert.ok(matchesEnvelope({...preset,dt_s}));
  for(const dt_s of [NaN,Infinity,-Infinity,0,minimum/2,maximum+1,String(maximum)])
    assert.equal(matchesEnvelope({...preset,dt_s}),false);
  const seedBounds=schema.properties.seed;
  for(const seed of [seedBounds.minimum,seedBounds.maximum])
    assert.ok(matchesEnvelope({...preset,seed}));
  for(const seed of [-1,0.5,NaN,seedBounds.maximum+1])
    assert.equal(matchesEnvelope({...preset,seed}),false);
});
test("nested fixture shape is typed and versioned without replay or biological interpretation",()=>{
  for(const member of schema.required){
    const spec=schema.properties[member];
    if(spec.type!=="object")continue;
    assert.equal(spec.additionalProperties,false);
    assert.deepEqual(keys(preset[member]),[...spec.required].sort());
    assert.equal(new Set(spec.required).size,spec.required.length);
  }
  const trace=readDocument("fixtures/reference_trace.json");
  const division=readDocument("fixtures/reference_division.json");
  assert.deepEqual(keys(trace),["cell","dt_s","events","food","seed","steps"]);
  assert.deepEqual(keys(division),["daughter_after","daughter_id","mutation_bp","parent_after","parent_initial","seed"]);
  assert.ok(Number.isSafeInteger(trace.events)); // field shape only; no interpretation of event bits
});
