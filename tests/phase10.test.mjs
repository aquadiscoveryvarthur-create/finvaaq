import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';

const temp=fs.mkdtempSync(path.join(os.tmpdir(),'aquaops-phase10-'));
const dataFile=path.join(temp,'data.json');
process.env.NODE_ENV='test';
process.env.DATA_FILE=dataFile;
const {server,inspectData}=await import('../server/index.js');
server.listen(0,'127.0.0.1');
await once(server,'listening');
const base=`http://127.0.0.1:${server.address().port}`;

const call=async(route,method='GET',body=null,token=null)=>{
 const response=await fetch(base+'/api/'+route,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const contentType=response.headers.get('content-type')||'';
 return {status:response.status,headers:response.headers,data:contentType.includes('json')?await response.json():await response.text()};
};

test('Phase 10: owner-only confidential backup and non-destructive checks', async()=>{
 try {
  assert.equal((await call('setup','POST',{email:'owner@example.invalid',password:'owner-super-strong-password'})).status,201);
  const ownerRes=await call('login','POST',{email:'owner@example.invalid',password:'owner-super-strong-password'});
  assert.equal(ownerRes.status,200);
  const owner=ownerRes.data.token;
  const unauth=await call('safety/diagnostics');
  assert.equal(unauth.status,401);
  assert.equal((await call('staff','POST',{email:'manager@example.invalid',password:'admin-super-strong-password',role:'admin'},owner)).status,201);
  assert.equal((await call('staff','POST',{email:'stock@example.invalid',password:'stock-super-strong-password',role:'stock'},owner)).status,201);
  const admin=(await call('login','POST',{email:'manager@example.invalid',password:'admin-super-strong-password'})).data.token;
  const stock=(await call('login','POST',{email:'stock@example.invalid',password:'stock-super-strong-password'})).data.token;
  for(const token of [admin,stock]){
   assert.notEqual((await call('safety/diagnostics','GET',null,token)).status,200);
   assert.notEqual((await call('safety/backup','GET',null,token)).status,200);
  }
  const before=JSON.parse(fs.readFileSync(dataFile,'utf8'));
  const diag=await call('safety/diagnostics','GET',null,owner);
  assert.equal(diag.status,200);
  assert.equal(diag.data.ok,true);
  assert.equal(diag.data.issueCount,0);
  assert.equal(diag.data.counts.staff,3);
  assert.deepEqual(JSON.parse(fs.readFileSync(dataFile,'utf8')),before,'diagnostics must not mutate data');
  const product=(await call('products','POST',{name:'Neon Tetra',sku:'fish001',pricePaise:5000,lowStock:10},owner));
  assert.equal(product.status,201);
  const productId=product.data.id;
  const recv=await call('inventory/movement','POST',{productId,type:'receive',quantity:20,reason:'test intake'},stock);
  assert.equal(recv.status,201);
  assert.equal((await call('zones','POST',{pin:'560087',area:'Test',feePaise:1000,active:true,approved:true},owner)).status,201);
  const order=await call('orders','POST',{customer:'Demo Customer',pin:'560087',items:[{productId,quantity:5}]},owner);
  assert.equal(order.status,201);
  assert.equal((await call('safety/diagnostics','GET',null,owner)).data.issueCount,0,'active reservation must match order');
  const backup=await call('safety/backup','GET',null,owner);
  assert.equal(backup.status,200);
  assert.match(backup.headers.get('content-disposition'),/^attachment; filename="aquaops-private-backup-/);
  assert.equal(backup.data.format,'aquaops-private-backup-v1');
  assert.equal(backup.data.data.users.length,3);
  assert.equal(backup.data.data.orders.length,1);
  assert.equal(backup.data.data.inventory[0].physical,20);
  assert.equal(backup.data.data.inventory[0].reserved,5);
  assert.deepEqual(backup.data.data.sessions,[],'login tokens must not appear in backup');
  assert.ok(backup.data.data.users[0].hash,'password hashes are included for offline restore');
  assert.equal(backup.data.data.audit[0].action,'backup_export','backup export should be audited');
  const persisted=JSON.parse(fs.readFileSync(dataFile,'utf8'));
  assert.equal(persisted.orders.length,1);
  assert.equal(persisted.sessions.length,3);
  assert.equal(persisted.audit[0].action,'backup_export');
  assert.equal(fs.readdirSync(temp).filter(f=>f.endsWith('.tmp')).length,0,'no stray temporary database files');
 } finally {await new Promise((resolve,reject)=>server.close(err=>err?reject(err):resolve()));fs.rmSync(temp,{recursive:true,force:true})}
});

test('Phase 10: read-only diagnostics flag mismatched quantities and broken relationships',()=>{
 const data={users:[],products:[{id:'p1',sku:'fish001'}],inventory:[{productId:'p1',physical:10,reserved:0,blocked:0}],orders:[{id:'o1',reference:'AQ-1',status:'stock_verification',items:[{productId:'p1',quantity:3}]}],shipments:[],movements:[]};
 const snapshot=JSON.stringify(data);
 const outcome=inspectData(data);
 assert.equal(outcome.ok,false);
 assert.ok(outcome.issues.some(i=>i.details.includes('Reserved stock')));
 assert.equal(JSON.stringify(data),snapshot,'inspection must not mutate records');
 const clean={...data,inventory:[{productId:'p1',physical:10,reserved:3,blocked:0}]};
 assert.equal(inspectData(clean).ok,true);
});

test('Phase 10: offline restore preserves old data and removes active sessions',async()=>{
 const {spawnSync}=await import('node:child_process');
 const restoreRoot=fs.mkdtempSync(path.join(os.tmpdir(),'aquaops-restore-'));
 try{
  fs.mkdirSync(path.join(restoreRoot,'tools'));
  fs.copyFileSync(new URL('../tools/restore-backup.mjs',import.meta.url),path.join(restoreRoot,'tools','restore-backup.mjs'));
  fs.writeFileSync(path.join(restoreRoot,'package.json'),'{"type":"module"}');
  const old={users:[],products:[],inventory:[],orders:[{id:'recent'}],shipments:[],audit:[],movements:[],sessions:[{token:'oldtoken'}]};
  const saved={users:[{email:'owner@example.invalid',hash:'hash',salt:'salt'}],products:[],inventory:[],orders:[{id:'saved'}],shipments:[],audit:[],movements:[],sessions:[{token:'NEVER_RESTORE'}]};
  fs.writeFileSync(path.join(restoreRoot,'data.json'),JSON.stringify(old));
  const backupPath=path.join(restoreRoot,'backup.json');
  fs.writeFileSync(backupPath,JSON.stringify({format:'aquaops-private-backup-v1',data:saved}));
  const run=spawnSync(process.execPath,[path.join(restoreRoot,'tools','restore-backup.mjs'),backupPath],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);
  const output=JSON.parse(fs.readFileSync(path.join(restoreRoot,'data.json'),'utf8'));
  assert.equal(output.orders[0].id,'saved');
  assert.deepEqual(output.sessions,[]);
  const safetyCopies=fs.readdirSync(restoreRoot).filter(name=>name.startsWith('data-before-restore-'));
  assert.equal(safetyCopies.length,1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(restoreRoot,safetyCopies[0]),'utf8')).orders[0].id,'recent');
 }finally{fs.rmSync(restoreRoot,{recursive:true,force:true})}
});
