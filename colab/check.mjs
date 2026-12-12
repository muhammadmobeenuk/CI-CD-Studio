import {readFileSync,lstatSync,createReadStream} from 'node:fs';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {compareColabReceipt} from './report.mjs';
const git=(...args)=>execFileSync('git',args,{encoding:'utf8'}).trim();
function read(file){
 const st=lstatSync(file);
 if(!st.isFile()||st.size>32768)throw Error('Expected a small JSON file');
 return JSON.parse(readFileSync(file,'utf8'));
}
try{
 const [receiptPath,reportPath]=process.argv.slice(2);
 if(!receiptPath||!reportPath)throw Error('Supply receipt.json and the downloaded report');
 const receipt=read(receiptPath);
 const result=compareColabReceipt(receipt,read(reportPath));
 const zip=resolve(dirname(receiptPath),'source.zip');
 if(!lstatSync(zip).isFile())throw Error('Expected original source.zip');
 const hash=createHash('sha256');
 for await(const data of createReadStream(zip))hash.update(data);
 if(hash.digest('hex')!==receipt.digest)throw Error('Archive changed since export');
 const changes=git('status','--porcelain','--untracked-files=normal');
 if(changes)throw Error('Checkout contains tracked changes or untracked files. Review git status.');
 if(git('rev-parse','HEAD')!==receipt.commit)throw Error('Stale report. HEAD has moved.');
 const complete=result.complete;
 console.log(JSON.stringify({scope:'local HEAD',commit:receipt.commit,unsigned:true,...result}));
 if(!complete)process.exitCode=1;
}catch(e){
 console.error(JSON.stringify({complete:false,error:e.message}));
 process.exitCode=2;
}
