import {DatabaseSync} from 'node:sqlite';
import {join} from 'node:path';
import {mkdirSync,existsSync,lstatSync} from 'node:fs';
import {hash} from './intelligence.mjs';
export function store(home,fn,readOnly=false){
 const file=join(home,'command-centre.sqlite');
 if(!existsSync(file)&&readOnly)return null;
 if(existsSync(file)&&(!lstatSync(file).isFile()||lstatSync(file).nlink!==1))throw Error('Invalid store');
 if(!readOnly)mkdirSync(home,{recursive:true,mode:0o700});
 const db=new DatabaseSync(file,{readOnly});
 try{
 db.exec('PRAGMA busy_timeout=3000; PRAGMA trusted_schema=OFF');
 if(!readOnly)db.exec(`PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,root TEXT UNIQUE, deps TEXT);
 CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, at INTEGER, kind TEXT, body TEXT, digest TEXT UNIQUE);
 CREATE INDEX IF NOT EXISTS by_kind ON audit(kind,seq DESC);
 CREATE TABLE IF NOT EXISTS samples(at INTEGER PRIMARY KEY,memory INTEGER,load INTEGER);
 CREATE TABLE IF NOT EXISTS leases(id TEXT PRIMARY KEY,pid INTEGER,run TEXT);
 CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY, project TEXT, sha TEXT, state TEXT, attempts INTEGER, evidence TEXT, updated INTEGER);
 CREATE INDEX IF NOT EXISTS by_project ON tasks(project,updated DESC);`);
 return fn(db);
 }finally{db.close()}
}
export function atomic(db,fn){
 db.exec('BEGIN IMMEDIATE');
 try{const v=fn();db.exec('COMMIT');return v}catch(e){db.exec('ROLLBACK');throw e}
}
export function record(db,kind,obj){
 const body=JSON.stringify(obj),at=Date.now();
 const prev=db.prepare('SELECT digest FROM audit ORDER BY seq DESC LIMIT 1').get()?.digest||'';
 const digest=hash(JSON.stringify([prev,at,kind,body]));
 db.prepare('INSERT INTO audit(at,kind,body,digest) VALUES(?,?,?,?)').run(at,kind,body,digest);
 return digest;
}
export function integrity(db){
 if(db.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw Error('Database integrity failed');
 let prev='';
 for(const x of db.prepare('SELECT * FROM audit ORDER BY seq').iterate()){
 if(hash(JSON.stringify([prev,x.at,x.kind,x.body]))!==x.digest)throw Error('Audit chain mismatch');
 prev=x.digest;
 }
 return prev;
}
