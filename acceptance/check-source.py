"""Test a reviewed archive handoff without providing the notebook any account access."""
import hashlib, io, json, zipfile
from pathlib import Path
from unittest.mock import patch
source=json.loads((Path(__file__).resolve().parents[1]/'colab/RepX-Colab.ipynb').read_text())
scope={}
exec(''.join(source['cells'][1]['source']),scope)
def example(letter):
    stream=io.BytesIO()
    with zipfile.ZipFile(stream,'w') as archive:
        archive.comment=(letter*40).encode()
        archive.writestr('package.json','{"name":"repx-ai"}')
    raw=stream.getvalue()
    return raw,hashlib.sha256(raw).hexdigest(),letter*40
data,digest,commit=example('a')
other,second,revision=example('b')
def forbidden():raise AssertionError('Unexpected upload')
def reject(fn):
    try:fn()
    except ValueError:return
    raise AssertionError('Invalid input accepted')
get=scope['reviewed_source']
plan=dict(minutes=1,rate=1,units=2)
read=scope['run_settings']
assert read(plan,lambda:digest)[1:]==(digest,None)
assert read(dict(plan,digest=digest,commit=commit),forbidden)[1:]==(digest,commit)
for bad in [dict(plan,digest=digest),dict(plan,commit=commit),dict(plan,rate=0),dict(plan,units=0)]:
    reject(lambda:read(bad,forbidden))
assert get(lambda:{'source.zip':data},digest,commit,True)==(data,False)
assert get(forbidden,digest,commit,True)==(data,True)
assert get(lambda:{'source.zip':other},second,revision,True)==(other,False)
reject(lambda:get(forbidden,second,commit,True))
assert scope['_studio_source'] is None
scope['_studio_source']=(digest,b'Changed')
with patch('subprocess.Popen',side_effect=AssertionError('Unverified code executed')):
    reject(lambda:scope['run_reviewed'](forbidden,dict(plan,digest=digest,commit=commit),forbidden,'build','unused.json',keep=True))
assert scope['_studio_source'] is None
reject(lambda:get(lambda:{'not-source.zip':data},digest,commit,True))
reject(lambda:get(lambda:{'source.zip':other},digest,commit,True))
get(lambda:{'source.zip':data},digest,commit,True)
assert get(lambda:{'source.zip':data},digest,commit,False)==(data,False)
assert scope['_studio_source'] is None
print('PASS: source binding, changed revision, rehash, upload validation, opt-out and legacy plan')
