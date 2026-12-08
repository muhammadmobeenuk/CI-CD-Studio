// Presentation-only preferences; no data, secrets, or action settings persisted.
const uxPrefsKey='repx-studio-display-v1';
const uxPrefsDefault=()=>({density:'comfortable',motion:'system',graphMap:false});
function uxPrefsNormalize(value){return {density:value?.density==='compact'?'compact':'comfortable',motion:value?.motion==='reduce'?'reduce':'system',graphMap:value?.graphMap===true};}
let uxPrefs=uxPrefsDefault();try{uxPrefs=uxPrefsNormalize(JSON.parse(localStorage.getItem(uxPrefsKey)||'null'));}catch{}
function uxApplyPrefs(persist=false,applyMaps=true){const doc=document.documentElement;doc.dataset.uxDensity=uxPrefs.density;doc.dataset.uxMotion=uxPrefs.motion;doc.dataset.graphMap=uxPrefs.graphMap?'on':'off';$('uxDensity').value=uxPrefs.density;$('uxMotion').value=uxPrefs.motion;$('uxMapDefault').checked=uxPrefs.graphMap;if(applyMaps)for(const [root,canvas] of uxCanvases)if(root.contains(canvas.viewport))canvas.showMap(uxPrefs.graphMap);if(persist){try{localStorage.setItem(uxPrefsKey,JSON.stringify(uxPrefs));set('uxPrefsStatus','Display preferences saved on this browser.');}catch{set('uxPrefsStatus','Browser storage unavailable. Changes apply only to this page.');}}}
let uxPrefsReturn=null;
$('uxPreferences').onclick=()=>{if(document.querySelector('dialog[open]'))return;const mobile=document.body.classList.contains('navopen');uxPrefsReturn=mobile?$('menu'):$('uxPreferences');if(mobile)closeNav(false);$('uxPreferencesDialog').showModal();$('uxDensity').focus();};
$('uxPrefsClose').onclick=()=>$('uxPreferencesDialog').close();$('uxPreferencesDialog').addEventListener('close',()=>uxPrefsReturn?.focus({preventScroll:true}));
for(const id of ['uxDensity','uxMotion','uxMapDefault'])$(id).addEventListener('change',()=>{const oldMap=uxPrefs.graphMap;uxPrefs=uxPrefsNormalize({density:$('uxDensity').value,motion:$('uxMotion').value,graphMap:$('uxMapDefault').checked});uxApplyPrefs(true,oldMap!==uxPrefs.graphMap);});
$('uxPrefsReset').onclick=()=>{uxPrefs=uxPrefsDefault();uxApplyPrefs(true);};uxApplyPrefs();
