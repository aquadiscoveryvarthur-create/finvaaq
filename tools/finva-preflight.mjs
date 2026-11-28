#!/usr/bin/env node
// FINVA Production Phase 1: read-only checks, no user data printed.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const dbPath=process.env.DATA_FILE?path.resolve(process.env.DATA_FILE):path.join(root,'data.json');
const checks=[];
const push=(level,message)=>checks.push({level,message});
const required=['users','products','inventory','orders','zones'];
if(!fs.existsSync(dbPath))push('FAIL','data.json not found. Run this from the existing FINVA project with the preserved data.json.');
else{
 try{
  const db=JSON.parse(fs.readFileSync(dbPath,'utf8'));
  for(const key of required) if(!Array.isArray(db[key]))push('FAIL',key+' is missing or not an array');
  if(required.every(k=>Array.isArray(db[k]))){
   const references=db.orders.map(o=>o.reference).filter(Boolean);
   if(new Set(references).size!==references.length)push('FAIL','Duplicate order references found');
   const productIds=new Set(db.products.map(p=>p.id));
   for(const rec of db.inventory){
    const vals=[rec.physical,rec.reserved,rec.blocked];
    if(!productIds.has(rec.productId))push('FAIL','An inventory row has no matching fish');
    if(vals.some(x=>!Number.isSafeInteger(x)||x<0)||rec.reserved+rec.blocked>rec.physical)push('FAIL','Inventory quantity integrity issue');
   }
   if(!checks.some(x=>x.level==='FAIL'))push('PASS','Readable JSON; required arrays and basic inventory checks passed');
   console.log('Data summary:',JSON.stringify({fish:db.products.length,orders:db.orders.length,inventory:db.inventory.length,deliveryZones:db.zones.length}));
  }
 }catch(e){push('FAIL','Cannot parse data.json: '+e.message)}
}
if(fs.existsSync(path.join(root,'public','finva-upi-qr.png')))push('PASS','Configured QR image exists (payee must still be verified manually)');
else push('WARN','UPI QR image missing. Check existing scanner before launch');
if(process.env.NODE_ENV==='production')push('WARN','Current server refuses production startup by design');
else push('WARN','Node server is LOCAL TEST ONLY and must not be internet exposed');
if(process.env.FINVA_SMS_PROVIDER==='msg91')push('WARN','Check MSG91 SMS OTP compliance, template approval and delivery using real credentials');
else push('WARN','Simulated on-screen OTP remains active. Must be disabled before launch');
push('WARN','PostgreSQL transactional order/inventory migration is not yet integrated');
push('WARN','No HTTPS / public reverse proxy or monitored restore strategy is configured');
for(const c of checks) console.log(c.level.padEnd(5),c.message);
console.log('Summary:',checks.filter(c=>c.level==='FAIL').length,'FAIL,',checks.filter(c=>c.level==='WARN').length,'WARN');
if(checks.some(c=>c.level==='FAIL'))process.exitCode=1;
