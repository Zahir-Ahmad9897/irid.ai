import test from 'node:test';
import assert from 'node:assert/strict';
import { identityFromFilename, validBulkIdentity } from '../src/lib/bulkEnrollment.js';

test('bulk filename contract extracts stable student metadata',()=>{
 assert.deepEqual(identityFromFilename('23MDCLE107__muhammad_nooran.jpg'),{registrationNumber:'23MDCLE107',name:'Muhammad Nooran'});
 assert.deepEqual(identityFromFilename('  cs-42__safi-ullah.png'),{registrationNumber:'CS-42',name:'Safi Ullah'});
});

test('bulk identity rejects filename-only names and unsafe identifiers',()=>{
 assert.equal(validBulkIdentity(identityFromFilename('student.jpg')),false);
 assert.equal(validBulkIdentity({registrationNumber:'../../x',name:'Student'}),false);
 assert.equal(validBulkIdentity({registrationNumber:'REG/01',name:'Student'}),true);
});
