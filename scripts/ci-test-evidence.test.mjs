import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {testEvidence} from './ci-test-evidence.mjs';
const sha='a'.repeat(40),root='/work/erp';
const report=()=>({success:true,numTotalTests:1,numPassedTests:1,numFailedTests:0,numPendingTests:0,numTodoTests:0,testResults:[{name:root+'/tests/auth.test.ts',assertionResults:[{fullName:'refuses a revoked account',status:'passed',failureMessages:['SECRET payload'],console:'SECRET console'}],message:'SECRET error'}],environment:{token:'SECRET env'}});
const encode=value=>Buffer.from(JSON.stringify(value));
test('binds exact report and source while emitting only test case identity and outcome',()=>{
  const input=encode(report()),result=testEvidence(input,sha,root,'success');
  assert.equal(result.status,'PASS');assert.equal(result.source_sha,sha);
  assert.equal(result.report_sha256,createHash('sha256').update(input).digest('hex'));
  assert.deepEqual(result.cases,[{file:'tests/auth.test.ts',name:'refuses a revoked account',status:'passed'}]);
  assert.doesNotMatch(JSON.stringify(result),/SECRET|\/work\//);
});
test('does not accept passing assertions after an unhandled runner error or missing invocation outcome',()=>{
  const bytes=encode(report());
  assert.equal(testEvidence(bytes,sha,root,'failure').status,'NOT_PASS');
  assert.equal(testEvidence(bytes,sha,root).status,'NOT_PASS');
  assert.equal(testEvidence(bytes,sha,root,'cancelled').counts.passed,1);
});
test('failed and pending tests remain explicitly unaccepted',()=>{
  for(const [status,key] of [['failed','numFailedTests'],['pending','numPendingTests'],['todo','numTodoTests']]){
    const value=report();value.success=false;value.numPassedTests=0;value[key]=1;value.testResults[0].assertionResults[0].status=status;
    assert.equal(testEvidence(encode(value),sha,root).status,'NOT_PASS');
  }
});
test('rejects a misleading aggregate count and a test outside the checkout',()=>{
  const value=report();value.numTotalTests=2;
  assert.throws(()=>testEvidence(encode(value),sha,root),/COUNT_MISMATCH/);
  value.numTotalTests=1;value.testResults[0].name='/work/credentials.test.ts';
  assert.throws(()=>testEvidence(encode(value),sha,root),/OUTSIDE_SOURCE_ROOT/);
});
test('empty successful reports do not prove a test pass',()=>{
  const value=report();value.numTotalTests=0;value.numPassedTests=0;value.testResults=[];
  assert.equal(testEvidence(encode(value),sha,root).status,'NOT_PASS');
});
test('rejects malformed report, unknown status and noncommit source identity',()=>{
  assert.throws(()=>testEvidence(Buffer.from('{'),sha,root));
  assert.throws(()=>testEvidence(encode(report()),'main',root),/SOURCE_SHA/);
  const value=report();value.testResults[0].assertionResults[0].status='success';
  assert.throws(()=>testEvidence(encode(value),sha,root),/INVALID_ASSERTION/);
});
