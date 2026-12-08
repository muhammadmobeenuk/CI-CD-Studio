import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
const root = new URL('../',import.meta.url);
const read = name => readFile(new URL(name,root),'utf8');
export async function compileFrontend(){
  const manifest=JSON.parse(await read('frontend/manifest.json'));
  if(!Array.isArray(manifest)||new Set(manifest).size!==manifest.length||manifest.some(n=>!/^\d{2}-[a-z-]+\.js$/.test(n)))throw Error('Invalid frontend manifest');
  const core=(await read('frontend/evidence-coordinator.mjs')).replace(/^export function /gm,'function ');
  const diagnostics=(await read('frontend/diagnostic-engine.mjs')).replace(/^export function /gm,'function ');
  const pipelineIntelligence=(await read('frontend/pipeline-intelligence.mjs')).replace(/^export function /gm,'function ');
  const recovery=(await read('frontend/recovery-engine.mjs')).replace(/^export function /gm,'function ');
  const analytics=(await read('frontend/analytics-intelligence.mjs')).replace(/^export function /gm,'function ');
  const performance=(await read('frontend/performance-utils.mjs')).replace(/^export function /gm,'function ');
  const chunks=await Promise.all(manifest.map(async name=>`\n// SOURCE: frontend/${name}\n${await read('frontend/'+name)}`));
  return '// Generated from frontend/manifest.json. Edit source files, then run node tools/build-frontend.mjs.\n'+core+'\n'+diagnostics+'\n'+pipelineIntelligence+'\n'+recovery+'\n'+analytics+'\n'+performance+chunks.join('')+'\n';
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  const output=await compileFrontend();
  if(process.argv.includes('--check')){
    if(output!==await read('app.js')){console.error('app.js is out of date');process.exitCode=1;}else console.log('Frontend bundle matches source');
  }else{await writeFile(new URL('app.js',root),output);console.log('Frontend bundle generated');}
}
