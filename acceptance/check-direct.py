"""Exercise the generated runtime code offline using a disposable npm project."""
import tempfile, subprocess, json, hashlib, zipfile, sys
from pathlib import Path
root = Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as folder:
    base = Path(folder)
    filename = 'studio-00000000-0000-4000-8000-000000000000.zip'
    archive = base / filename
    commit = 'a' * 40
    with zipfile.ZipFile(archive, 'w') as z:
        z.comment = commit.encode()
        z.writestr('package.json', json.dumps(dict(name='repx-ai', version='1.0.0',
            scripts={'type-check':'node -e "process.exit(0)"','test':'node test.cjs','build':'node -e "process.exit(0)"'})))
        z.writestr('package-lock.json',json.dumps(dict(name='repx-ai',lockfileVersion=3,packages={'':{'name':'repx-ai','version':'1.0.0'}})))
        z.writestr('test.cjs',"""const path=process.argv.find(v=>v.startsWith('--outputFile.json=')).split('=')[1];
require('fs').writeFileSync(path,JSON.stringify({success:true,numTotalTests:1,numPassedTests:1,numFailedTests:0,numPendingTests:0,numTodoTests:0}))""")
    receipt = dict(schema=1,repository='muhammadmobeenuk/RepX-AI',commit=commit,digest=hashlib.sha256(archive.read_bytes()).hexdigest())
    (base/'receipt.json').write_text(json.dumps(receipt))
    (base/'source.zip').write_bytes(archive.read_bytes())
    js = """import {loadJob,program} from './colab/cloud.mjs';
console.log(program(loadJob(process.argv[1],'build',2,1,1,0).plan,process.argv[2]))"""
    code = subprocess.check_output(['node','--input-type=module','-e',js,folder,filename],cwd=root,text=True)
    code = code.replace('/content/'+filename,archive.as_posix())
    report = json.loads(subprocess.check_output([sys.executable,'-c',code],text=True,timeout=150))
    assert not archive.exists() and report['state']=='finished' and len(report['steps'])==4
    js = """import {compareColabReceipt} from './colab/report.mjs';
if(!compareColabReceipt(JSON.parse(process.argv[1]),JSON.parse(process.argv[2])).complete)process.exit(1)"""
    subprocess.run(['node','--input-type=module','-e',js,json.dumps(receipt),json.dumps(report)],cwd=root,check=True)
    print('PASS: generated Python, npm ci, type-check, test fixture, build, archive removal and report validation')
