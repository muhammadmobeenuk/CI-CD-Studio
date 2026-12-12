import {assess} from '/readiness.mjs';
const primaryScope=true;
let currentView='home';
const by=id=>document.getElementById(id);
const get=async path=>{
 const reply=await fetch(path,{headers:{'X-RepX-Monitor':'1'},signal:AbortSignal.timeout(6000),cache:'no-store'});
 if(!reply.ok)throw Error('Local monitor unavailable');
 return reply.json();
};
const foregroundPoll=(fn,delay)=>{
 setInterval(()=>{if(!document.hidden)fn()},delay);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)fn()});
};
const changeView=()=>{};
function navigate(){
 const key=location.hash==='#checks'?'checks':location.hash==='#colab'?'colab':'queue';
 currentView=key==='queue'?'orchestration':key;
 for(const [k,id] of Object.entries({checks:'checks',colab:'cloudPilot',queue:'sched'}))by(id).hidden=k!==key;
 for(const a of document.querySelectorAll('nav a')){
  if(a.hash==='#'+key)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');
 }
 if(key==='queue')window.dispatchEvent(new Event('studio-queue-view'));
}
const identity=get('/api/package').then(data=>{by('version').textContent=data.version;return data}).catch(()=>null);
const file=by('localReport'),info=by('evidence'),rows=by('checkResults');
let index=0;
async function inspect(){
 const id=++index;
 rows.replaceChildren();info.textContent='No report selected';
 const item=file.files[0];if(!item)return;
 if(item.size>32768){info.textContent='Select a summary.json under 32 KiB.';return}
 try{
  const record=JSON.parse(await item.text()),pkg=await identity;
  if(id!==index)return;
  if(!pkg){info.textContent='Package identity unavailable. Restart Studio.';return}
  const result=assess(record,pkg);
  info.textContent=result.status.toUpperCase()+' · '+result.reason+(result.finished?' · '+new Date(result.finished).toLocaleString():'');
  result.stages?.forEach((status,i)=>{
   const box=document.createElement('div'),label=document.createElement('b');
   label.className=status;label.textContent=status;
   box.append(['Inventory','Frontend','Tests','Browser'][i],label);rows.append(box);
  });
 }catch{if(id===index)info.textContent='Invalid report. Choose the original summary.json.'}
}
file.onchange=inspect;by('clearReport').onclick=()=>{file.value='';inspect()};
window.addEventListener('hashchange',navigate);
