import {lstatSync,readFileSync} from 'node:fs';
export function readTotals(file){
 try{
  const st=lstatSync(file);
  if(!st.isFile()||st.size>64*1024*1024)return null;
  const v=JSON.parse(readFileSync(file,'utf8'));
  const {numTotalTests:total,numPassedTests:passed,numFailedTests:failed,numPendingTests:skipped,numTodoTests:todo,success}=v;
  if(typeof success!=='boolean'||![total,passed,failed,skipped,todo].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=10000000)
     ||total!==passed+failed+skipped+todo)return null;
  return {total,passed,failed,skipped,todo,success};
 }catch{return null}
}
export function classifyTests(code,data){
 if(code!==0||data?.failed||data?.success===false)return 'failed';
 if(!data||!data.total||data.skipped||data.todo)return 'incomplete';
 return 'passed';
}
export function describeTests(t){
 return t?t.passed+'/'+t.total+' passed · '+t.failed+' failed · '+t.skipped+' skipped · '+t.todo+' todo':'Test counts unavailable';
}
