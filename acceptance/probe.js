(()=>{
 const result=text=>window.parent.document.documentElement.dataset.studioResult=text;
 const by=id=>document.getElementById(id);
 const check=(ok,description)=>{if(!ok)throw Error(description)};
 async function test(){
  const target=Number(new URLSearchParams(location.search).get('width'));
  check(Math.abs(innerWidth-target)<30,'viewport width '+innerWidth);
  for(let i=0;i<40&&by('sqCPU')?.textContent!=='27%';i++)await new Promise(r=>setTimeout(r,100));
  check(by('sqCPU').textContent==='27%'&&by('sqList').textContent.includes('#8'),'queue rendering');
  const local=location.pathname==='/desk';
  for(const id of ['sched','cloudPilot']){
   if(local&&id==='cloudPilot'){
    location.hash='colab';
    await new Promise(r=>setTimeout(r,60));
   }
   const e=by(id), rect=e.getBoundingClientRect();
   check(rect.width>0&&rect.left>=-2&&rect.right<=innerWidth+2&&e.scrollWidth<=e.clientWidth+2,id+' overflow or hidden');
  }
  const input=(id,value)=>{const e=by(id);e.value=value;e.dispatchEvent(new Event('input',{bubbles:true}))};
  input('sqAction','run impact');
  check(by('sqCopy').disabled,'missing base accepted');
  input('sqBase','a'.repeat(40));
  check(!by('sqCopy').disabled&&by('sqCommand').textContent.includes('run impact'),'command builder');
  input('cpRate','2');input('cpUnits','1');input('cpBudget','30');
  check(!by('cpPlan').value,'unsafe estimate accepted');
  input('cpUnits','10');check(JSON.parse(by('cpPlan').value).minutes===30,'plan missing');
  const header={schema:1,repository:'muhammadmobeenuk/RepX-AI',commit:'a'.repeat(40),digest:'b'.repeat(64)};
  const setFile=(id,data)=>{
   const transfer=new DataTransfer();transfer.items.add(new File([JSON.stringify(data)],'fixture.json',{type:'application/json'}));
   by(id).files=transfer.files;by(id).dispatchEvent(new Event('change'));
  };
  setFile('cpReceipt',header);
  setFile('cpReport',{...header,schema:3,run:'1'.repeat(32),state:'finished',active:null,target:'build',tests:{total:6,passed:5,failed:0,skipped:1,todo:0,success:true},steps:['install','type-check','test','build'].map(name=>({name,seconds:1,code:0}))});
  for(let i=0;i<10&&by('cpBars').children.length!==4;i++)await new Promise(r=>setTimeout(r,50));
  check(by('cpBars').children.length===4,'report import');
  check(by('cpTests').textContent.includes('5/6 passed')&&by('cpStatus').textContent.includes('incomplete'),'skipped tests not visible');
  const copied=JSON.parse(by('cpPlan').value);
  check(copied.commit===header.commit&&copied.digest===header.digest,'receipt not bound to plan');
  by('cpReset').click();check(!by('cpBars').children.length,'report reset');
  check(!JSON.parse(by('cpPlan').value).commit,'stale commit after reset');
  if(local){
   location.hash='checks';
   await new Promise(r=>setTimeout(r,60));
   const box=by('checks').getBoundingClientRect();
   check(box.width>0&&box.right<=innerWidth+2,'workstation not visible');
   setFile('localReport',{schema:1,version:'wrong'});
   for(let i=0;i<10&&!by('evidence').textContent.includes('INVALID');i++)await new Promise(r=>setTimeout(r,50));
   check(by('evidence').textContent.includes('INVALID'),'mismatched report not rejected');
  }
  if(local){
   location.hash='overview';
   for(let i=0;i<30&&!by('pRuns').querySelector('.pRun');i++)await new Promise(r=>setTimeout(r,60));
   check(by('pPercent').textContent==='2%'&&by('pBars').children.length===7,'overview history and budget');
   check(by('pRuns').querySelector('.pRun')?.textContent.includes('main'),'recent run row');
   by('findPage').click();input('pageQuery','release');
   check(by('pageLinks').children.length===1,'page search');
   by('pageLinks').querySelector('a').click();
   for(let i=0;i<30&&!by('pProof').textContent.includes('PASS');i++)await new Promise(r=>setTimeout(r,60));
   check(!by('release').hidden&&by('pProof').textContent.includes('PASS')&&by('pPlan').disabled,'main release guard');
   location.hash='accounts';
   for(let i=0;i<25&&by('accounts').hidden;i++)await new Promise(r=>setTimeout(r,50));
   check(!by('accounts').hidden&&by('opRows').children.length===3,'account center');
   location.hash='live';
   for(let i=0;i<25&&by('opDone').textContent!=='32';i++)await new Promise(r=>setTimeout(r,50));
   check(by('opDone').textContent==='32'&&by('opPlot').querySelector('svg')&&by('opState').textContent==='Reporter online','live signal chart');
   location.hash='settings';
   for(let i=0;i<20&&by('costReserve').textContent!=='0.312';i++)await new Promise(r=>setTimeout(r,60));
   check(by('costReserve').textContent==='0.312'&&by('costSlots').textContent==='1','forecast missing');
   check(!by('settings').hidden&&by('stReuse').checked&&!by('stGitHubGuard').checked,'settings defaults');
   check(by('planDevices').getBoundingClientRect().width>0,'GPU planner missing');
  }
  check(!window.studioErrors.length,'script error '+window.studioErrors[0]);
  result('pass');
 }
 test().catch(e=>result(String(e.message).slice(0,100)));
})();
