import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceSummary, csv, validatePolicy } from '../src/academic-policy.js';
import { calculateAttainment, validateObe } from '../src/obe.js';
import { validateSubscriptionConfig } from '../src/modules.js';

const policy={minimumAttendance:75,basis:'session',lateCredit:.5,excused:'exclude',editHours:24,lecture:{quiz:20,final:80},lab:{task:100}};
const random=(seed=>()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/2**32))(9897);

test('500 randomized attendance histories preserve numeric invariants',()=>{
 const statuses=['present','absent','late','excused'];
 for(let run=0;run<500;run+=1){
  const records=Array.from({length:1+Math.floor(random()*100)},()=>({state:'finalized',status:statuses[Math.floor(random()*statuses.length)],hours:.1+random()*8}));
  const rules={...policy,basis:random()>.5?'session':'hours',lateCredit:random(),excused:['exclude','present','absent'][Math.floor(random()*3)]};
  const result=attendanceSummary(records,rules);
  assert.ok(result.percentage===null||(result.percentage>=0&&result.percentage<=100));
  assert.ok(result.earned>=0&&result.earned<=result.possible);
 }
});

test('random complete OBE matrices never exceed attainment boundaries',()=>{
 for(let run=0;run<250;run+=1){
  const ids=Array.from({length:1+Math.floor(random()*20)},(_,i)=>`s${i}`);
  const maximum=1+Math.floor(random()*200);
  const document={outline:'source',feedback:'',plos:[{code:'P1',description:'PLO'}],clos:[{code:'C1',description:'CLO',plos:['P1']}],questions:[{code:'Q1',clo:'C1',maximum}],marks:ids.map(studentId=>({studentId,question:'Q1',score:random()*maximum})),weeklyPlan:[],cqi:[],studentTarget:random()*100,cohortTarget:random()*100};
  const result=calculateAttainment(document,ids);
  assert.equal(result.complete,true);
  assert.ok(result.clos[0].percentage>=0&&result.clos[0].percentage<=100);
  assert.ok(result.plos[0].percentage>=0&&result.plos[0].percentage<=100);
 }
});

test('non-finite and structural adversarial values fail closed',()=>{
 for(const value of [NaN,Infinity,-Infinity,'75',null,undefined]) assert.throws(()=>validatePolicy({...policy,minimumAttendance:value}));
 const base={outline:'x',feedback:'',plos:[{code:'P1',description:'x'}],clos:[{code:'C1',description:'x',plos:['P1']}],questions:[{code:'Q1',clo:'C1',maximum:10}],marks:[],weeklyPlan:[],cqi:[],studentTarget:50,cohortTarget:60};
 for(const score of [NaN,Infinity,-1,11,'5']) assert.throws(()=>validateObe({...base,marks:[{studentId:'s',question:'Q1',score}]}));
 for(const limits of [{maxUsers:0},{maxUsers:1.2},{maxUsers:'2'},Object.fromEntries([['__proto__',1]]),{unknown:1}]) assert.throws(()=>validateSubscriptionConfig({limits}));
});

test('CSV neutralizes every spreadsheet formula prefix after whitespace',()=>{
 const output=csv([['=1+1',' +cmd','\t@SUM(A1)','-2','safe']]);
 for(const dangerous of ['"\'=1+1"','"\' +cmd"','"\'\t@SUM(A1)"','"\'-2"']) assert.ok(output.includes(dangerous));
});
