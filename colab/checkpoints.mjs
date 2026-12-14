import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const uuid=/^[a-f0-9-]{36}$/i;
const stagePattern=/^(0[1-9]|1[0-2])-[a-z-]+$/;
export function stageIdentity(ctx,session,executionId,stageId,code){
 if(!/^[a-f0-9]{32}$/.test(ctx.runHex)||!(/^[a-f0-9]{40}$/.test(ctx.commit))||!(/^[a-f0-9]{64}$/.test(ctx.digest))||!uuid.test(executionId)||!stagePattern.test(stageId)||!/^runtimes\/[A-Za-z0-9_-]+\/sessions\/[A-Za-z0-9_-]+$/.test(session))throw Error('Invalid stage checkpoint identity');
 return {schema:1,run:ctx.runHex,commit:ctx.commit,digest:ctx.digest,session,executionId,stageId,codeDigest:sha(code)};
}
export function validateStageResult(value,stageId){
 if(!value||value.id!==stageId||value.order!==Number(stageId.slice(0,2))||!['passed','failed','blocked','timeout','cancelled','not_applicable','skipped'].includes(value.status)||!Number.isInteger(value.exitCode)||!Number.isFinite(value.seconds)||value.seconds<0||(['passed','not_applicable'].includes(value.status)&&value.exitCode!==0))throw Error('Invalid stage checkpoint result');
 return value;
}
export function readCheckpoint(text,identity){
 if(typeof text!=='string'||Buffer.byteLength(text)>262144)throw Error('Oversize checkpoint');
 const cp=JSON.parse(text);
 if(!cp||cp.state!=='COMPLETE'||Object.entries(identity).some(([k,v])=>cp.identity?.[k]!==v))throw Error('Unconfirmed checkpoint identity');
 return validateStageResult(cp.result,identity.stageId);
}
export function checkpointPath(ctx,stageId){return `${ctx.remoteHome}/checkpoints/${stageId}.json`}
// A per-stage exclusive claim survives a lost response. The same completed execution
// may return its result, but an incomplete or differently identified execution never replays.
export function wrapStage(code,identity,remoteHome){
 const pyString=x=>JSON.stringify(x);
 return `# studio-run: ${identity.run}
# studio-stage: ${identity.stageId}
import os as _os, json as _json, io as _io, contextlib as _cl
from pathlib import Path as _Path
_identity = _json.loads(${pyString(JSON.stringify(identity))})
_dir = _Path(${pyString(remoteHome)}) / 'checkpoints'
_dir.mkdir(parents=True, exist_ok=True)
_claim = _dir / (_identity['stageId'] + '.claim')
_result = _dir / (_identity['stageId'] + '.json')
if _result.exists():
    _old = _json.loads(_result.read_text(encoding='utf-8'))
    if _old.get('identity') != _identity or _old.get('state') != 'COMPLETE':
        raise RuntimeError('Stage checkpoint identity conflict')
    print(_json.dumps(_old['result']))
else:
    try:
        with _claim.open('x', encoding='utf-8') as _f:
            _json.dump(_identity, _f); _f.flush(); _os.fsync(_f.fileno())
    except FileExistsError:
        raise RuntimeError('Stage execution already claimed; completion unknown; no replay')
    if _os.name == 'posix':
        _fd = _os.open(_dir,_os.O_RDONLY)
        try: _os.fsync(_fd)
        finally: _os.close(_fd)
    _buffer = _io.StringIO()
    with _cl.redirect_stdout(_buffer):
        exec(compile(${pyString(code)}, '<studio-stage>', 'exec'), {'__name__':'__main__'})
    _value = _json.loads(_buffer.getvalue().strip().splitlines()[-1])
    if _value.get('id') != _identity['stageId'] or _value.get('order') != int(_identity['stageId'][:2]):
        raise RuntimeError('Stage checkpoint result identity mismatch')
    _record = _json.dumps(dict(identity=_identity,state='COMPLETE',result=_value),ensure_ascii=True)
    if len(_record.encode('utf-8')) > 262144: raise RuntimeError('Stage checkpoint too large')
    _tmp = _result.with_suffix('.tmp')
    with _tmp.open('x',encoding='utf-8') as _f:
        _f.write(_record); _f.flush(); _os.fsync(_f.fileno())
    _os.replace(_tmp,_result)
    if _os.name == 'posix':
        _fd = _os.open(_dir,_os.O_RDONLY)
        try: _os.fsync(_fd)
        finally: _os.close(_fd)
    print(_json.dumps(_value))
`;
}
