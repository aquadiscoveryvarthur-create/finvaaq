import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const script=path.join(root,'tools','finva-safe-backup.mjs');
const preflight=path.join(root,'tools','finva-preflight.mjs');
const example={users:[],sessions:[{token:'must-not-be-backed-up'}],products:[{id:'p1',sku:'fish001'}],inventory:[{productId:'p1',physical:5,reserved:2,blocked:0}],orders:[],zones:[]};
function run(file,args,env){return spawnSync(process.execPath,[file,...args],{cwd:root,env:{...process.env,...env},encoding:'utf8',timeout:10000})}
test('encrypted backup, integrity verification, recovery COPY, and rejected wrong passphrase',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'finva-prod1-test-'));
 try{
  const data=path.join(dir,'data.json'),out=path.join(dir,'backups'),restored=path.join(dir,'recovery.json');
  fs.writeFileSync(data,JSON.stringify(example));
  const env={DATA_FILE:data,FINVA_BACKUP_DIR:out,FINVA_BACKUP_PASSPHRASE:'a-long-test-only-passphrase-2026'};
  const created=run(script,['create'],env);
  assert.equal(created.status,0,created.stderr);
  const backups=fs.readdirSync(out);
  assert.equal(backups.length,1);
  const backup=path.join(out,backups[0]);
  assert.equal(fs.readFileSync(backup,'utf8').includes('must-not-be-backed-up'),false);
  assert.equal(run(script,['verify',backup],env).status,0);
  const wrong=run(script,['verify',backup],{...env,FINVA_BACKUP_PASSPHRASE:'different-but-long-passphrase'});
  assert.notEqual(wrong.status,0);
  const rec=run(script,['restore-copy',backup,restored],env);
  assert.equal(rec.status,0,rec.stderr);
  const recovered=JSON.parse(fs.readFileSync(restored,'utf8'));
  assert.deepEqual(recovered.sessions,[]);
  assert.equal(recovered.inventory[0].reserved,2);
  assert.equal(JSON.parse(fs.readFileSync(data,'utf8')).sessions.length,1,'Restore must not mutate live DB');
  assert.notEqual(run(script,['restore-copy',backup,restored],env).status,0,'Must not overwrite existing recovery copy');
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
test('production preflight detects invalid inventory',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'finva-preflight-test-'));
 try{
  const data=path.join(dir,'data.json');fs.writeFileSync(data,JSON.stringify({...example,inventory:[{productId:'p1',physical:1,reserved:3,blocked:0}]}));
  const output=run(preflight,[],{DATA_FILE:data});
  assert.notEqual(output.status,0);assert.match(output.stdout,/Inventory quantity integrity issue/);
 }finally{fs.rmSync(dir,{recursive:true,force:true})}
});
