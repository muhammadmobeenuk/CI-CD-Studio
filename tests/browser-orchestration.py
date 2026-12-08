"""UI fixtures only; no live workflows or production records."""
from playwright.sync_api import sync_playwright
from pathlib import Path
import os,datetime
base=Path(__file__).resolve().parents[1];errors=[];calls=[]
sha='a'*40; rid='b'*64; now=datetime.datetime.now(datetime.timezone.utc).isoformat()
state={'connected':False,'controls':False,'imported':False,'current':False}
def fixture(path,opts):
 if path.endswith('/session'):return {'ok':True,'data':{'controls':state['controls'],'reviewedReruns':False,'nonce':'fixture','localDelivery':True}}
 if path.endswith('/local-delivery'):
  if opts and opts.get('method')=='POST':
   import json
   b=json.loads(opts['body']);calls.append(b);state['imported']=True
   return {'ok':True,'data':{'id':'test-only'}}
  return {'ok':True,'data':{'available':True,'inbox':'D:\\WorkStation\\RepX-CI-Studio-v7\\local-delivery\\inbox','staging':{'current_id':rid if state['current'] else None,'previous_id':None,'generation':1 if state['current'] else 0},'releases':[{'id':rid,'commit_sha':sha,'digest':'c'*64,'bytes':1234567,'imported':now}] if state['imported'] else [],'jobs':[{'id':'test-only','kind':'import','stage':'complete','status':'passed','detail':'Test fixture verified'}] if state['imported'] else [],'events':[{'stage':'complete','at':now,'detail':'Test fixture event'}] if state['imported'] else [],'active':False,'interrupted':False}}
 return {'ok':False,'data':{'error':'GitHub disconnected in test environment'}}
with sync_playwright() as w:
 b=w.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH','/usr/bin/chromium'),args=['--no-sandbox']);p=b.new_page(viewport={'width':1440,'height':1050});p.set_default_timeout(5000);p.on('pageerror',lambda e:errors.append(str(e)));p.expose_function('fixture',fixture)
 html=(base/'index.html').read_text().replace('<script src="app.js"></script>','<script>window.fetch=async(path,options)=>{const r=await window.fixture(path,options||{});return {ok:r.ok,json:async()=>r.data};};'+(base/'app.js').read_text()+'</script>')
 p.set_content(html);p.locator('a[data-view=orchestration]').click();p.wait_for_function("document.getElementById('releaseCount').textContent==='0'");assert p.locator('#releaseGraph .v7node').count()==4;assert p.locator('#releaseExecute').is_disabled();assert p.locator('#retryExecute').is_disabled()
 if os.getenv('V7_SCREENSHOT'):p.screenshot(path=os.environ['V7_SCREENSHOT'],full_page=True)
 for width in [320,390,768,1024,1440]:
  p.set_viewport_size({'width':width,'height':950});p.wait_for_timeout(100);assert p.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'),width
  if width==390 and os.getenv('V7_MOBILE'):p.screenshot(path=os.environ['V7_MOBILE'],full_page=True)
 state['controls']=True;p.evaluate('session=null');p.locator('#releaseRefresh').click();p.wait_for_function("document.getElementById('releaseResult').textContent.includes('controls enabled')");p.locator('#releaseSha').fill('x;echo invalid');assert p.locator('#releaseExecute').is_disabled();p.locator('#releaseSha').fill(sha);p.locator('#releaseConfirm').fill('IMPORT '+sha);assert p.locator('#releaseExecute').is_enabled();p.locator('#releaseExecute').click();p.wait_for_function("document.getElementById('releaseCount').textContent==='1'");assert len(calls)==1 and calls[0]['sha']==sha
 p.locator('#releaseKind').select_option('promote');assert p.locator('#releaseGraph .v7node').count()==3;p.locator('#releaseSelect').select_option(rid);p.locator('#releaseConfirm').fill('PROMOTE '+rid);assert p.locator('#releaseExecute').is_enabled();p.locator('#releaseKind').select_option('rollback');assert p.locator('#releaseExecute').is_disabled();p.locator('#releaseKind').select_option('recover');assert p.locator('#releaseExecute').is_disabled();assert not errors,errors;print('V7 orchestration: disconnected state, fixed pipeline presets, exact typed confirmation, controls, five responsive widths, no fake records, zero JS errors PASS');b.close()
