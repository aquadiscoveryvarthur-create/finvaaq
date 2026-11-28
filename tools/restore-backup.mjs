// Offline, explicit recovery tool. NEVER runs as part of npm start.
// Usage from AquaOps project root: node tools/restore-backup.mjs "C:\\path\\to\\backup.json"
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const target=path.join(root,'data.json');
const source=process.argv[2];
if(!source){console.error('Usage: node tools/restore-backup.mjs "path-to-aquaops-private-backup.json"');process.exit(1)}
let data;
try{
 const envelope=JSON.parse(fs.readFileSync(path.resolve(source),'utf8'));
 if(envelope?.format!=='aquaops-private-backup-v1'||!envelope?.data)throw Error('Not an AquaOps private backup');
 data=envelope.data;
 for(const k of ['users','products','inventory','orders','shipments','audit','movements'])if(!Array.isArray(data[k]))throw Error('Missing '+k+' data array');
 if(!data.users.every(u=>u&&typeof u.email==='string'&&typeof u.hash==='string'&&typeof u.salt==='string'))throw Error('Invalid staff login records');
}catch(e){console.error('Backup validation failed:',e.message);process.exit(1)}
// Backups contain all previous records and password hashes; session tokens are deliberately removed.
data={...data,sessions:[]};
try{
 const tag=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
 if(fs.existsSync(target)){
  const previous=path.join(root,'data-before-restore-'+tag+'.json');
  fs.copyFileSync(target,previous,fs.constants.COPYFILE_EXCL);
  console.log('Original data saved privately at:',previous);
 }
 const tmp=path.join(root,'.data-restore-'+randomUUID()+'.tmp');
 try{fs.writeFileSync(tmp,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});fs.renameSync(tmp,target)}
 finally{fs.rmSync(tmp,{force:true})}
 console.log('Restore complete. Sign in again; earlier sessions were cleared.');
}catch(e){console.error('Restore failed:',e.message);process.exitCode=1}
