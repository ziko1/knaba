import {createHash} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,relative,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

// Export only synthetic test names and outcomes. Never copy failure messages,
// console output, request bodies, process environment or machine paths.
export function testEvidence(bytes,sourceSha,testRoot,invocation='unknown'){
  if(!/^[a-f0-9]{40}$/.test(sourceSha))throw Error('INVALID_SOURCE_SHA');
  if(!['success','failure','cancelled','skipped','unknown'].includes(invocation))throw Error('INVALID_INVOCATION_OUTCOME');
  if(bytes.length>64*1024*1024)throw Error('REPORT_TOO_LARGE');
  const report=JSON.parse(bytes.toString('utf8'));
  if(!Array.isArray(report.testResults)||report.testResults.length>10000)throw Error('INVALID_TEST_RESULTS');
  const root=resolve(testRoot),cases=[];
  const statuses=new Set(['passed','failed','pending','todo','skipped','disabled']);
  for(const suite of report.testResults){
    if(typeof suite.name!=='string'||!Array.isArray(suite.assertionResults))throw Error('INVALID_SUITE');
    const path=relative(root,resolve(root,suite.name));
    if(!path||path==='..'||path.startsWith('..'+sep)||isAbsolute(path))throw Error('TEST_OUTSIDE_SOURCE_ROOT');
    for(const assertion of suite.assertionResults){
      if(cases.length>=100000||typeof assertion.fullName!=='string'||assertion.fullName.length>2000||!statuses.has(assertion.status))throw Error('INVALID_ASSERTION');
      cases.push({file:path.split(sep).join('/'),name:assertion.fullName,status:assertion.status});
    }
  }
  const counts={total:cases.length,passed:0,failed:0,pending:0,todo:0};
  for(const item of cases)counts[item.status==='passed'?'passed':item.status==='failed'?'failed':item.status==='todo'?'todo':'pending']++;
  for(const [actual,key] of [['total','numTotalTests'],['passed','numPassedTests'],['failed','numFailedTests'],['pending','numPendingTests'],['todo','numTodoTests']]){
    if(!Number.isSafeInteger(report[key])||report[key]!==counts[actual])throw Error('REPORT_COUNT_MISMATCH');
  }
  // Vitest can report success:true when every assertion passed but an unhandled
  // error made the actual process fail. The process/step outcome is authoritative.
  const passed=invocation==='success'&&report.success===true&&counts.total>0&&counts.passed===counts.total;
  return {schema_version:1,source_sha:sourceSha,report_sha256:createHash('sha256').update(bytes).digest('hex'),scope:'CI CPU and PostgreSQL tests only; browser, device, production and client acceptance excluded',invocation,status:passed?'PASS':'NOT_PASS',counts,cases};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const [input,output,sha,root,invocation='unknown']=process.argv.slice(2);
  if(!input||!output||!sha||!root)throw Error('Expected report output source-sha source-root');
  const evidence=testEvidence(await readFile(input),sha,root,invocation);
  await writeFile(output,JSON.stringify(evidence,null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify({source_sha:evidence.source_sha,status:evidence.status,counts:evidence.counts}));
}
