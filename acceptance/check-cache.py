"""Local npm cache smoke test with a synthetic package. No Google credentials needed."""
import base64, hashlib, io, json, tarfile, tempfile, threading, time, zipfile
from pathlib import Path
from http.server import BaseHTTPRequestHandler, HTTPServer
root=Path(__file__).resolve().parents[1]
scope={}
src=''.join(json.loads((root/'colab/RepX-Colab.ipynb').read_text())['cells'][1]['source'])
exec(src,scope)
package=io.BytesIO()
with tarfile.open(fileobj=package,mode='w:gz') as tar:
    data=json.dumps({'name':'studio-fixture','version':'1.0.0'}).encode()
    info=tarfile.TarInfo('package/package.json')
    info.size=len(data)
    tar.addfile(info,io.BytesIO(data))
body=package.getvalue()
requests=[]
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        requests.append(self.path)
        self.send_response(200)
        self.send_header('Cache-Control','public, max-age=3600')
        self.send_header('Content-Length',str(len(body)))
        self.end_headers()
        self.wfile.write(body)

with tempfile.TemporaryDirectory() as tmp:
    folder=Path(tmp)
    server=HTTPServer(('127.0.0.1',0),Handler)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url='http://127.0.0.1:'+str(server.server_port)+'/fixture.tgz'
    dep={'version':'1.0.0','resolved':url,'integrity':'sha512-'+base64.b64encode(hashlib.sha512(body).digest()).decode()}
    meta={'name':'repx-ai','version':'1.0.0','dependencies':{'studio-fixture':'1.0.0'},'scripts':{'type-check':'node -e "require(\'studio-fixture/package.json\')"'}}
    lock={'name':'repx-ai','version':'1.0.0','lockfileVersion':3,'packages':{'':meta,'node_modules/studio-fixture':dep}}
    path=folder/'source.zip'
    with zipfile.ZipFile(path,'w') as z:
        z.comment=b'a'*40
        z.writestr('package.json',json.dumps(meta))
        z.writestr('package-lock.json',json.dumps(lock))
    uploads=[]
    data=path.read_bytes()
    plan=dict(minutes=1,rate=1,units=1,digest=hashlib.sha256(data).hexdigest(),commit='a'*40)
    def upload():
        uploads.append(1)
        return {'source.zip':data}
    def run():
        return scope['run_reviewed'](upload,plan,None,'type-check',folder/'run.json',reuse=True,keep=True)
    try:
        first=run()
        assert first['state']=='finished' and first['downloads']['mode']=='new' and requests==['/fixture.tgz']
    finally:
        server.shutdown()
        server.server_close()
    path.unlink()
    second=run()
    assert first['sourceMode']=='upload' and second['sourceMode']=='session'
    assert first['run']!=second['run'] and len(uploads)==1
    scope['clear_studio_source']()
    assert scope['_studio_source'] is None
    assert second['state']=='finished' and second['downloads']['mode']=='available'
    assert second['downloads']['previousRun']==first['run']
    assert second['downloads']['previousSeconds']==first['steps'][0]['seconds']
    old=Path(scope['_studio_cache']['dir'].name)
    (folder/'package.json').write_text(json.dumps(meta))
    (folder/'package-lock.json').write_text(json.dumps(lock)+'\n')
    scope['configure_downloads'](folder,{},second,True)
    assert second['downloads']=={'mode':'new'} and not old.exists()
    scope['configure_downloads'](folder,{},second,False)
    assert scope['_studio_cache'] is None
    print('PASS: one source upload, two separate runs, first fetch, disconnected second install, lockfile invalidation, explicit cleanup')
