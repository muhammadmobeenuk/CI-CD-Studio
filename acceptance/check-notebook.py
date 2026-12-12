"""Offline synthetic checks of notebook control flow and the actual Studio parser."""
import hashlib, json, subprocess, tempfile, time, zipfile
from pathlib import Path
from unittest.mock import patch
root=Path(__file__).resolve().parents[1]
notebook=json.loads((root/'colab/RepX-Colab.ipynb').read_text())
scope={}
for cell in notebook['cells']:
    if cell['cell_type']=='code':
        compile(''.join(cell['source']),'notebook','exec')
exec(''.join(notebook['cells'][1]['source']),scope)
with tempfile.TemporaryDirectory() as d:
    folder=Path(d)
    archive=folder/'source.zip'
    with zipfile.ZipFile(archive,'w') as z:
        z.comment=b'a'*40
        z.writestr('package.json','{"name":"repx-ai"}')
        z.writestr('package-lock.json','{}')
    digest=hashlib.sha256(archive.read_bytes()).hexdigest()
    receipt=dict(schema=1,repository='muhammadmobeenuk/RepX-AI',commit='a'*40,digest=digest)
    cases=[]
    for expected in ('finished','timeout','interrupted','failed','missing','skipped'):
        saved=[]
        class Simulated:
            pid=987654
            def __init__(self,args,**kwargs):
                self.testing=args[1]=='test'
                if self.testing:
                    dest=Path(next(f.split('=',1)[1] for f in args if f.startswith('--outputFile.json=')))
                    if expected in ('finished','skipped'):
                        skip=int(expected=='skipped')
                        dest.write_text(json.dumps(dict(success=True,numTotalTests=12,numPassedTests=12-skip,numFailedTests=0,numPendingTests=skip,numTodoTests=0,testResults=['private output'])))
            def wait(self,timeout=None):
                if self.testing and timeout is not None:
                    if expected=='timeout':raise subprocess.TimeoutExpired('npm',1)
                    if expected=='interrupted':raise KeyboardInterrupt()
                    if expected=='failed':return 1
                return 0
        with patch('subprocess.check_output',return_value='v24.0.0'),patch('subprocess.Popen',Simulated),patch('os.killpg') as stop:
            output=folder/(expected+'.json')
            final=scope['verify'](archive,digest,'build',output,time.monotonic()+120,lambda p:saved.append(json.loads(Path(p).read_text())))
            assert 'private output' not in output.read_text()
            if expected=='missing':assert final['steps'][-1]['code']==65
            assert final['state']=={'missing':'failed','skipped':'finished'}.get(expected,expected) and final==json.loads(output.read_text())
            assert stop.call_count==int(expected in ('interrupted','timeout'))
            assert len(saved)==(3 if expected in ('finished','skipped') else 2)
            for item in saved:
                assert item['run']==final['run'] and item['state']=='checkpoint'
                cases.append([item,False])
            cases.append([final,expected=='finished'])
    subprocess.run(['node','--input-type=module','-e',"""
import {compareColabReceipt} from './colab/report.mjs';
import {readFileSync} from 'node:fs';
const [receipt,cases]=JSON.parse(readFileSync(0,'utf8'));
for(const [report,expected] of cases) {
 const actual=compareColabReceipt(receipt,report);
 if(actual.complete!==expected)throw Error('Wrong outcome for '+report.state);
}
console.log('PASS: '+cases.length+' reports parsed, only the full success accepted.');
"""],cwd=root,input=json.dumps([receipt,cases]),text=True,check=True)
