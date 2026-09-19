import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePolicy,attendanceSummary,csv} from '../src/academic-policy.js';
import {calculateAttainment,validateObe,scrutinize} from '../src/obe.js';
import {isActiveEntitlement,selectMembership,validateSubscriptionConfig} from '../src/modules.js';
const rules={minimumAttendance:75,basis:'session',lateCredit:0.5,excused:'exclude',editHours:24,lecture:{mid:25,final:75},lab:{task:100}};
const doc={outline:'Approved outline',feedback:'',plos:[{code:'P1',description:'Problem solving'}],clos:[{code:'C1',description:'Analysis',plos:['P1']}],questions:[{code:'Q1',clo:'C1',maximum:10}],marks:[{studentId:'s1',question:'Q1',score:8},{studentId:'s2',question:'Q1',score:4}],weeklyPlan:[],cqi:[],studentTarget:50,cohortTarget:60};
test('attainment uses verified numeric results and cohort denominator',()=>{const r=calculateAttainment(doc,['s1','s2']);assert.equal(r.clos[0].percentage,50);assert.equal(r.clos[0].attained,false);assert.equal(r.plos[0].percentage,50);});
test('missing marks remain incomplete rather than zero',()=>{const r=calculateAttainment({...doc,marks:doc.marks.slice(0,1)},['s1','s2']);assert.equal(r.complete,false);assert.equal(r.clos[0].percentage,null);});
test('marks cannot reference an outside student',()=>assert.throws(()=>calculateAttainment(doc,['s1']),/outside/));
test('duplicate marks and out-of-range scores rejected',()=>{assert.throws(()=>validateObe({...doc,marks:[...doc.marks,doc.marks[0]]}));assert.throws(()=>validateObe({...doc,marks:[{...doc.marks[0],score:11}]}));});
test('invalid mappings and thresholds rejected',()=>{assert.throws(()=>validateObe({...doc,studentTarget:''}));assert.throws(()=>validateObe({...doc,clos:[{...doc.clos[0],plos:['other']}]}));});
test('paper scrutiny identifies unassessed outcomes',()=>assert.deepEqual(scrutinize({...doc,clos:[...doc.clos,{code:'C2',description:'Other',plos:[]}]}).unassessedClos,['C2']));
test('weekly distribution rejects duplicate weeks and blank topics',()=>{
 assert.throws(()=>validateObe({...doc,weeklyPlan:[{week:1,topic:'Introduction'},{week:1,topic:'Revision'}]}),/Weekly/);
 assert.throws(()=>validateObe({...doc,weeklyPlan:[{week:1,topic:'   '}]}),/Weekly/);
});
test('CQI evidence requires a non-empty action and accountable owner',()=>{
 assert.throws(()=>validateObe({...doc,cqi:[{action:'',owner:'Coordinator',status:'open'}]}),/CQI/);
 assert.throws(()=>validateObe({...doc,cqi:[{action:'Remedial tutorial',owner:'  ',status:'open'}]}),/CQI/);
});
test('attendance boundary and pending evidence',()=>{const rows=['present','present','present','absent'].map(status=>({state:'finalized',status}));const summary=attendanceSummary(rows,rules);assert.equal(summary.eligible,true);assert.deepEqual([summary.totalClasses,summary.totalPresent,summary.totalAbsent],[4,3,1]);assert.equal(attendanceSummary([...rows,{state:'review',status:'present'}],rules).eligible,null);});
test('cancelled and excused sessions do not silently count absent',()=>{const r=attendanceSummary([{state:'cancelled',status:'absent'},{state:'finalized',status:'excused'},{state:'finalized',status:'late'}],rules);assert.equal(r.percentage,50);assert.equal(r.possible,1);});
test('hours basis and no records',()=>{assert.equal(attendanceSummary([],rules).eligible,null);assert.equal(attendanceSummary([{state:'finalized',status:'present',hours:3},{state:'finalized',status:'absent',hours:1}],{...rules,basis:'hours'}).percentage,75);});
test('policy validation rejects malformed maxima and rule values',()=>{for(const patch of [{minimumAttendance:101},{lateCredit:-1},{editHours:1.2},{lecture:{bad:0}}])assert.throws(()=>validatePolicy({...rules,...patch}));});
test('CSV escapes separators, quotes and spreadsheet formulas',()=>{assert.equal(csv([['=SUM(A1)','a,b','say "yes"']]),'"\'=SUM(A1)","a,b","say ""yes"""');});
test('future, suspended and expired subscriptions denied',()=>{const row={status:'active',starts_at:'2026-01-01',ends_at:'2026-03-01'};assert.equal(isActiveEntitlement(row,new Date('2026-02-01')),true);assert.equal(isActiveEntitlement(row,new Date('2025-12-01')),false);assert.equal(isActiveEntitlement(row,new Date('2026-03-01')),false);assert.equal(isActiveEntitlement({...row,status:'suspended'},new Date('2026-02-01')),false);});
test('explicit organization never falls back to an unauthorized tenant',()=>{const memberships=[{organizationId:'a'},{organizationId:'b'}];assert.equal(selectMembership(memberships,'b').organizationId,'b');assert.equal(selectMembership(memberships,'c'),null);});
test('subscription configuration validates tiers, dates and quota keys',()=>{const value=validateSubscriptionConfig({tier:'enterprise',limits:{maxCameras:20},startsAt:'2026-01-01',endsAt:'2027-01-01'});assert.equal(value.tier,'enterprise');assert.equal(value.limits.maxCameras,20);assert.throws(()=>validateSubscriptionConfig({tier:'free'}));assert.throws(()=>validateSubscriptionConfig({limits:{unknown:2}}));assert.throws(()=>validateSubscriptionConfig({startsAt:'2027-01-01',endsAt:'2026-01-01'}));});
