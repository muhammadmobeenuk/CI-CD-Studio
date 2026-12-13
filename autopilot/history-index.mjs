import {createHash} from 'node:crypto';
import {appendFileSync} from 'node:fs';
import {join} from 'node:path';

export const fingerprint = job => createHash('sha256').update(JSON.stringify(job)).digest('hex');
export function recordEvidence(home,job,write) {
  const row={id:job.id,sha:job.sha,finished:job.finished,state:job.state,profile:job.profile,
    tests:job.tests,seconds:job.seconds,hash:fingerprint(job)};
  appendFileSync(join(home,'verification-history.jsonl'),JSON.stringify(row)+'\n',{mode:0o600,flush:true});
  if(job.evidenceKey) write('reuse/'+job.evidenceKey+'.json',row);
}
export function readEvidence(read,key) {
  if(!/^[0-9a-f]{64}$/.test(key)) return null;
  const row=read('reuse/'+key+'.json');
  if(!/^[0-9a-f-]{36}$/.test(row?.id))return null;
  const job=read('job-'+row.id+'.json');
  return job && job.id===row.id && fingerprint(job)===row.hash ? job : null;
}
