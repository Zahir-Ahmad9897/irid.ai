import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateKey, duplicateRegistrationNumbers, identityFromFilename, semestersForDepartment, validBulkCandidate, validBulkIdentity } from '../src/lib/bulkEnrollment.js';

test('bulk filename contract extracts stable student metadata',()=>{
 assert.deepEqual(identityFromFilename('23MDCLE107__muhammad_nooran.jpg'),{registrationNumber:'23MDCLE107',name:'Muhammad Nooran'});
 assert.deepEqual(identityFromFilename('  cs-42__safi-ullah.png'),{registrationNumber:'CS-42',name:'Safi Ullah'});
});

test('different photos cannot silently merge into one batch identity',()=>{
 const duplicates=duplicateRegistrationNumbers([
  {registrationNumber:'reg-01',status:'pending'},
  {registrationNumber:'REG-01',status:'error'},
  {registrationNumber:'REG-02',status:'pending'},
  {registrationNumber:'REG-02',status:'done'},
 ]);
 assert.deepEqual([...duplicates],['REG-01']);
});

test('bulk candidates require type-specific academic metadata',()=>{
 const base={registrationNumber:'REG-01',name:'Student',departmentId:'d1',personType:'student'};
 assert.equal(validBulkCandidate({...base,semesterId:''}),false);
 assert.equal(validBulkCandidate({...base,semesterId:'s1'}),false);
 assert.equal(validBulkCandidate({...base,semesterId:'s1',batchNumber:'2026',courseOfferingIds:['co1']}),true);
 assert.equal(validBulkCandidate({...base,registrationNumber:'',semesterId:'s1',batchNumber:'2026',courseOfferingIds:['co1']}),true);
 assert.equal(validBulkCandidate({...base,personType:'faculty',registrationNumber:'',semesterId:'',email:'',password:'',confirmPassword:''}),true);
 assert.equal(validBulkCandidate({...base,personType:'faculty',semesterId:'',email:'faculty@example.edu',password:'SecurePass123!',confirmPassword:'SecurePass123!'}),true);
 assert.equal(validBulkCandidate({...base,personType:'faculty',semesterId:'',email:'faculty@example.edu',password:'',confirmPassword:''}),false);
 assert.equal(validBulkCandidate({...base,personType:'visitor',semesterId:'s1'}),false);
});

test('semester choices cannot cross departments and duplicate files have stable keys',()=>{
 const semesters=[{id:'s1',departmentId:'d1'},{id:'s2',departmentId:'d2'}];
 assert.deepEqual(semestersForDepartment(semesters,'d1'),[semesters[0]]);
 const file={name:'student.jpg',size:42,lastModified:100};
 assert.equal(candidateKey(file),candidateKey({...file}));
 assert.notEqual(candidateKey(file),candidateKey({...file,size:43}));
});

test('bulk identity permits a missing optional ID but rejects unsafe identifiers',()=>{
 assert.equal(validBulkIdentity({registrationNumber:'',name:'Student'}),true);
 assert.equal(validBulkIdentity({registrationNumber:'../../x',name:'Student'}),false);
 assert.equal(validBulkIdentity({registrationNumber:'REG/01',name:'Student'}),true);
});
