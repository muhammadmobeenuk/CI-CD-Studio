import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {CHECKS,validateEvidence,executeEvidence} from './evidence.mjs';
import {ensureSchemaVersion} from './history.mjs';
const fail=(message,status=400)=>Object.assign(Error(message),{safe:true,status});
export function validatePlan(input){
 if(!input||typeof input.name!=='string'||!input.name.trim()||input.name.trim().length>80||!Array.isArray(input.nodes)||input.nodes.length<1||input.nodes.length>CHECKS.length)throw fail('A name and 1–4 supported stages are required');
 const nodes=input.nodes.map(n=>{if(!n||!CHECKS.includes(n.key)||!Array.isArray(n.after)||n.after.length>3||new Set(n.after).size!==n.after.length||n.after.some(k=>!CHECKS.includes(k)||k===n.key))throw fail('Invalid stage or prerequisite');return {key:n.key,after:[...n.after]};});
 const keys=new Set(nodes.map(n=>n.key));if(keys.size!==nodes.length||nodes.some(n=>n.after.some(k=>!keys.has(k))))throw fail('Duplicate stages or missing prerequisites');
 const order=[];while(order.length<nodes.length){const next=nodes.find(n=>!order.includes(n.key)&&n.after.every(k=>order.includes(k)));if(!next)throw fail('Dependency cycle detected');order.push(next.key);}
 return {name:input.name.trim(),nodes,order};
}
const validUuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(x);
export function createPipelines(filename=':memory:'){
 const db=new DatabaseSync(filename);db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS plans(id TEXT PRIMARY KEY, definition TEXT NOT NULL, created TEXT NOT NULL); CREATE TABLE IF NOT EXISTS executions(id TEXT PRIMARY KEY, plan_id TEXT NOT NULL, target TEXT NOT NULL, started TEXT NOT NULL, finished TEXT, report TEXT);`);
 const schemaVersion=ensureSchemaVersion(db,'pipelines',1);
 const readPlan=r=>({id:r.id,created:r.created,...JSON.parse(r.definition)});
 const readExecution=r=>({id:r.id,planId:r.plan_id,started:r.started,finished:r.finished,target:JSON.parse(r.target),state:r.report?JSON.parse(r.report).state:'unconfirmed',report:r.report?JSON.parse(r.report):null});
 return {
  schemaVersion,
  save(input){const p=validatePlan(input),id=randomUUID(),created=new Date().toISOString();db.exec('BEGIN IMMEDIATE');try{if(db.prepare('SELECT COUNT(*) n FROM plans').get().n>=50)throw fail('Plan library full (50). Remove an unused definition first.',409);db.prepare('INSERT INTO plans VALUES(?,?,?)').run(id,JSON.stringify(p),created);db.exec('COMMIT');return {id,created,...p};}catch(e){db.exec('ROLLBACK');throw e;}},
  remove(id){if(!validUuid(id))throw fail('Invalid plan identifier');db.exec('BEGIN IMMEDIATE');try{if(db.prepare('SELECT 1 FROM executions WHERE plan_id=? LIMIT 1').get(id))throw fail('Executed definitions are retained for audit integrity',409);if(!db.prepare('DELETE FROM plans WHERE id=?').run(id).changes)throw fail('Plan not found',404);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}},
  plan(id){if(!validUuid(id))throw fail('Invalid plan identifier');const r=db.prepare('SELECT * FROM plans WHERE id=?').get(id);if(!r)throw fail('Plan not found',404);return readPlan(r);},
  snapshot(){return {plans:db.prepare('SELECT * FROM plans ORDER BY created DESC,id DESC').all().map(readPlan),executions:db.prepare('SELECT * FROM executions ORDER BY started DESC,id DESC LIMIT 150').all().map(readExecution),limits:{plans:50,completed:100,unconfirmed:50}};},
  async run(planId,input,adapters){const plan=this.plan(planId);const target=validateEvidence({...input,steps:plan.order});const id=randomUUID(),started=new Date().toISOString();db.exec('BEGIN IMMEDIATE');try{if(!db.prepare('SELECT 1 FROM plans WHERE id=?').get(planId))throw fail('Plan no longer exists',404);if(db.prepare('SELECT COUNT(*) n FROM executions WHERE finished IS NULL').get().n>=50)throw fail('Unconfirmed journal capacity reached; inspect local ledger',409);db.prepare('INSERT INTO executions(id,plan_id,target,started) VALUES(?,?,?,?)').run(id,planId,JSON.stringify(target),started);db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}
   // Incomplete records stay unconfirmed after a crash. Never automatically repeat them.
   const report=await executeEvidence(target,{...adapters,dependencies:Object.fromEntries(plan.nodes.map(n=>[n.key,n.after]))});const finished=new Date().toISOString();db.exec('BEGIN IMMEDIATE');try{db.prepare('UPDATE executions SET finished=?,report=? WHERE id=?').run(finished,JSON.stringify(report),id);db.exec('DELETE FROM executions WHERE id IN (SELECT id FROM executions WHERE finished IS NOT NULL ORDER BY started DESC,id DESC LIMIT -1 OFFSET 100)');db.exec('COMMIT');}catch(e){db.exec('ROLLBACK');throw e;}return {id,planId,started,finished,target,state:report.state,report};
  },close(){db.close();}
 };
}
