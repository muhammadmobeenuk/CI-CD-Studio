import {spawnSync} from 'node:child_process';
import {readFileSync,readdirSync,statSync,existsSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline/promises';
import {verifyRelease} from '../tools/verify-release.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const probe=String.raw`
$ErrorActionPreference='Stop'
$principal=New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
$scopes=@(Get-ExecutionPolicy -List | Where-Object { $_.ExecutionPolicy -ne 'Undefined' } | ForEach-Object { [string]$_.Scope })
$marked=@()
foreach ($name in @('Studio-Common','Start-Studio','Stop-Studio','Restart-Studio','Get-StudioStatus','Install-StudioStartup','Uninstall-StudioStartup')) {
  $file=Join-Path (Get-Location).Path ('windows\'+$name+'.ps1')
  $zone=Get-Content -LiteralPath $file -Stream Zone.Identifier -ErrorAction SilentlyContinue
  if ($zone -match '^ZoneId=[34]') { $marked+=$name }
}
[ordered]@{
 elevated=$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
 policy=[string](Get-ExecutionPolicy)
 scopes=$scopes
 marked=$marked
 missing=@('Get-NetTCPConnection','Get-ScheduledTask','Get-CimInstance','Invoke-CimMethod' | ForEach-Object { if (-not (Get-Command $_ -ErrorAction SilentlyContinue)) { $_ } })
} | ConvertTo-Json -Compress
`;
function lastResult(){
  const parent=join(homedir(),'Studio-Colab','verification');
  try {
    const latest=readdirSync(parent).filter(n=>n.startsWith('V19.0.0-preview.1-')).map(n=>join(parent,n,'tests.local.log'))
      .filter(p=>existsSync(p)).sort((a,b)=>statSync(b).mtimeMs-statSync(a).mtimeMs)[0];
    if(!latest||statSync(latest).size>20000000)return;
    const log=readFileSync(latest,'utf8');
    const patterns={SCRIPT_POLICY:/PSSecurityException|running scripts is disabled|not digitally signed/i,
      ACCESS_DENIED:/access is denied|UnauthorizedAccessException/i,STARTUP_TIMEOUT:/failed to become ready/i,
      PORT_CONFLICT:/PORT_CONFLICT|EADDRINUSE/i,MISSING_COMMAND:/CommandNotFoundException/i,
      INVALID_PARAMETER:/ParameterBindingException/i,PROPERTY_ERROR:/PropertyNotFoundStrict/i};
    for(const block of log.split(/^not ok /m).slice(1)){
      const section=block.split(/^\s*\.\.\.\s*$/m)[0];
      if(!section.includes('studio-lifecycle.test.mjs'))continue;
      const code=Object.entries(patterns).find(([,pattern])=>pattern.test(section))?.[0]||'UNKNOWN';
      console.log('Previous lifecycle test',parseInt(block,10),code);
    }
  }catch{console.log('Previous diagnostics unavailable.')}
}
async function run(){
  if(process.platform!=='win32')throw Error('Windows required. No lifecycle pass recorded.');
  if(Number(process.versions.node.split('.')[0])<24)throw Error('Use Node.js 24 or newer.');
  await verifyRelease();
  if(process.argv.includes('--previous'))lastResult();
  const shell=join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const result=spawnSync(shell,['-NoLogo','-NoProfile','-NonInteractive','-Command',probe],{cwd:root,encoding:'utf8',timeout:30000});
  if(result.status!==0)throw Error('Windows PowerShell preflight failed. Check Windows PowerShell 5.1 availability.');
  const p=JSON.parse(result.stdout.trim().replace(/^\uFEFF/,''));
  console.log('Windows PowerShell',p.policy,'configured scopes',p.scopes.join(', ')||'none');
  if(p.elevated)throw Error('Use a standard non-elevated PowerShell window.');
  if(p.missing.length)throw Error('Windows commands unavailable — '+p.missing.join(', '));
  if(p.marked.length)console.log('Internet-marked scripts',p.marked.join(', '));
  if(p.policy==='AllSigned'||(p.policy==='Restricted'&&p.scopes.length))throw Error('Configured policy restricts unsigned scripts. Use an approved signed installation or contact your administrator.');
  if(p.marked.length && ['Restricted','RemoteSigned','Unrestricted'].includes(p.policy))
    throw Error('Review the marked scripts and their source before trusting them. No files were unblocked. See V19-WINDOWS.md.');
  const env={...process.env};
  if(p.policy==='Restricted'){
    const rl=createInterface({input:process.stdin,output:process.stdout});
    try {
      const answer=await rl.question('Windows default restricts local scripts. After reviewing Studio, type YES to use RemoteSigned for this verification process and its children only. No permanent change. ');
      if(answer.trim()!=='YES')throw Error('Cancelled before script execution.');
    } finally { rl.close() }
    env.PSExecutionPolicyPreference='RemoteSigned';
  }
  const all=process.argv[2]==='full';
  const args=all?['acceptance/workstation.mjs']:['--test','--test-reporter=spec','tests/studio-lifecycle.test.mjs'];
  const child=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',env});
  process.exitCode=child.status??1;
}
run().catch(e=>{console.error('BLOCKED',e.message);process.exitCode=2});
