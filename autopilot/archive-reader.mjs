import {openSync,closeSync,readSync,fstatSync} from 'node:fs';
import {createHash} from 'node:crypto';

// Keep a single descriptor until the remote job has finished. Never load
// the entire Git archive into the dashboard process.
export function openArchive(path) {
  const fd=openSync(path,'r');
  let closed=false;
  function close(){if(!closed){closed=true;closeSync(fd)}}
  try {
    const length=fstatSync(fd).size;
    if (!length || length>512*1024**2) throw Error('Invalid archive length');
    function subarray(start,end){
      if(closed||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>length||start>end)throw Error('Invalid archive read');
      const out=Buffer.allocUnsafe(end-start);
      for(let off=0;off<out.length;){
        const n=readSync(fd,out,off,out.length-off,start+off);
        if(!n) throw Error('Short archive read');
        off+=n;
      }
      return out;
    }
    function digest(){
      const h=createHash('sha256');
      for(let i=0;i<length;i+=1048576)h.update(subarray(i,Math.min(length,i+1048576)));
      return h.digest('hex');
    }
    return {length,subarray,digest,close};
  } catch(e){close();throw e}
}
