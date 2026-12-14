// Explicit isolated interpreter; never modify PATH, install packages, or weaken -I.
import {spawnSync} from 'node:child_process';
import {existsSync,lstatSync,realpathSync} from 'node:fs';
import {join,isAbsolute} from 'node:path';
export const PLAYWRIGHT_VERSION='1.66.0';
const probe=`import sys,importlib.metadata,json; from playwright.sync_api import sync_playwright; print(json.dumps({'python':sys.version.split()[0],'playwright':importlib.metadata.version('playwright'),'isolated':bool(sys.flags.isolated)}))`;
export function browserDiagnostic(result){
 const message=String(result?.stderr||'')+'\n'+String(result?.stdout||'');
 if(result?.error?.code==='ENOENT')return 'PYTHON_NOT_FOUND';
 if(result?.error?.code==='ETIMEDOUT')return 'BROWSER_TIMEOUT';
 if(result?.error)return 'SUBPROCESS_ERROR';
 if(/ModuleNotFoundError|PackageNotFoundError/.test(message))return 'PLAYWRIGHT_MISSING';
 if(/Executable doesn't exist|distribution.*not found|channel.*not found/i.test(message))return 'BROWSER_MISSING';
 if(/BrowserType.launch|TargetClosedError|Failed to launch/i.test(message))return 'BROWSER_LAUNCH_FAILED';
 if(/TimeoutError/.test(message))return 'BROWSER_TIMEOUT';
 if(/AssertionError/.test(message))return 'UI_ASSERTION_FAILED';
 return result?.status===0?'OK':'BROWSER_CHECK_FAILED';
}
export function browserEnvironment({platform=process.platform,env=process.env,run=spawnSync,exists=existsSync}={}){
 const managed=platform==='win32'&&env.LOCALAPPDATA?join(env.LOCALAPPDATA,'RepX-Studio-Python','Scripts','python.exe'):null;
 const explicit=env.STUDIO_PYTHON;
 if(explicit&&(!isAbsolute(explicit)||!exists(explicit)))return {ok:false,code:'INVALID_INTERPRETER',source:'explicit'};
 const candidate=explicit|| (managed&&exists(managed)?managed:platform==='win32'?'python':'python3');
 const source=explicit?'explicit':candidate===managed?'managed':'path';
 const result=run(candidate,['-I','-c',probe],{encoding:'utf8',timeout:15000,windowsHide:true,maxBuffer:65536});
 if(result.status!==0)return {ok:false,code:browserDiagnostic(result),source};
 try{
 const p=JSON.parse(result.stdout);
 if(p.isolated!==true||!/^3\.\d+\.\d+$/.test(p.python)||p.playwright!==PLAYWRIGHT_VERSION)return {ok:false,code:'DEPENDENCY_VERSION_MISMATCH',source};
 return {ok:true,source,python:p.python,playwright:p.playwright,executable:candidate};
 }catch{return {ok:false,code:'INVALID_ENVIRONMENT_PROBE',source}}
}
export function publicEnvironment(result){const {executable,...safe}=result;return safe}
export function browserReceipt(result){
 if(result.status!==0)return {ok:false,code:browserDiagnostic(result),exit:result.status};
 const hits=String(result.stdout||'').match(/^90 layout checks\. Errors \[\]\r?$/gm)||[];
 return {ok:hits.length===1,code:hits.length===1?'OK':'BROWSER_EVIDENCE_INCOMPLETE',exit:result.status,layoutChecks:hits.length===1?90:0};
}
