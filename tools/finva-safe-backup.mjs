#!/usr/bin/env node
// FINVA Production Preparation: encrypted, read-only backup and recovery drill.
// No dependencies. Never overwrites an existing backup or the live data.json.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomBytes,createHash,scryptSync,createCipheriv,createDecipheriv} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const source=process.env.DATA_FILE?path.resolve(process.env.DATA_FILE):path.join(root,'data.json');
const backupDir=process.env.FINVA_BACKUP_DIR?path.resolve(process.env.FINVA_BACKUP_DIR):path.join(root,'private-backups');
const pass=process.env.FINVA_BACKUP_PASSPHRASE;
const cmd=process.argv[2]||'help';
function fail(message){console.error('ERROR:',message);process.exit(1)}
function requirePass(){if(!pass||pass.length<16)fail('Set FINVA_BACKUP_PASSPHRASE to a private, memorable passphrase of 16+ characters. Do not share it.');}
function validate(data){
 if(!data||typeof data!=='object')fail('Backup data is not an object');
 for(const key of ['users','products','inventory','orders','zones'])if(!Array.isArray(data[key]))fail('Missing '+key+' array');
 return data;
}
function derive(passphrase,salt){return scryptSync(passphrase,salt,32,{N:16384,r:8,p:1,maxmem:64*1024*1024})}
function backupPayload(){const data=validate(JSON.parse(fs.readFileSync(source,'utf8')));return JSON.stringify({...data,sessions:[]});}
function decrypt(file){
 const packageData=JSON.parse(fs.readFileSync(file,'utf8'));
 if(packageData.format!=='finva-encrypted-backup-v1'||packageData.kdf!=='scrypt-16384-8-1' ||packageData.cipher!=='aes-256-gcm')fail('Unsupported backup format');
 const salt=Buffer.from(packageData.salt,'base64'),iv=Buffer.from(packageData.iv,'base64'),tag=Buffer.from(packageData.tag,'base64');
 if(salt.length!==16||iv.length!==12||tag.length!==16)fail('Invalid cryptographic parameters');
 const dec=createDecipheriv('aes-256-gcm',derive(pass,salt),iv);dec.setAuthTag(tag);
 const plain=Buffer.concat([dec.update(Buffer.from(packageData.data,'base64')),dec.final()]);
 const data=validate(JSON.parse(plain.toString('utf8')));
 if(Array.isArray(data.sessions)&&data.sessions.length)fail('Refusing to restore live login sessions');
 return {data,plaintext:plain};
}
if(cmd==='create'){
 requirePass();if(!fs.existsSync(source))fail('data.json not found: '+source);
 const plaintext=Buffer.from(backupPayload(),'utf8');const salt=randomBytes(16),iv=randomBytes(12);
 const cipher=createCipheriv('aes-256-gcm',derive(pass,salt),iv);
 const encrypted=Buffer.concat([cipher.update(plaintext),cipher.final()]);
 const payload={format:'finva-encrypted-backup-v1',createdAt:new Date().toISOString(),cipher:'aes-256-gcm',kdf:'scrypt-16384-8-1',salt:salt.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),data:encrypted.toString('base64')};
 fs.mkdirSync(backupDir,{recursive:true,mode:0o700});
 const filename=`finva-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomBytes(4).toString('hex')}.encrypted.json`;
 const target=path.join(backupDir,filename);
 fs.writeFileSync(target,JSON.stringify(payload),{flag:'wx',mode:0o600});
 // Verify ciphertext round-trip before reporting success.
 const result=decrypt(target);if(!result.plaintext.equals(plaintext))fail('Backup failed verification');
 console.log('Encrypted backup CREATED and VERIFIED:',target);console.log('Keep the file AND passphrase separately. No active sessions are included.');
}else if(cmd==='verify'){
 requirePass();const file=process.argv[3];if(!file)fail('Usage: node tools/finva-safe-backup.mjs verify <backup-file>');
 const {data}=decrypt(path.resolve(file));console.log('Backup VERIFIED:',data.orders.length,'orders;',data.products.length,'products; no active login sessions.');
}else if(cmd==='restore-copy'){
 requirePass();const file=process.argv[3],dest=process.argv[4];if(!file||!dest)fail('Usage: node tools/finva-safe-backup.mjs restore-copy <backup-file> <new-file-path>');
 const target=path.resolve(dest);if(target===source)fail('Refusing to overwrite the live data.json. Choose a new filename.');
 const {data}=decrypt(path.resolve(file));
 fs.writeFileSync(target,JSON.stringify(data,null,2),{flag:'wx',mode:0o600});
 console.log('Recovery COPY created:',target);console.log('This did not modify the live data.json. Review it offline before any manual recovery.');
}else{
 console.log('Usage: node tools/finva-safe-backup.mjs create | verify <file> | restore-copy <file> <new-file>');
 console.log('Set FINVA_BACKUP_PASSPHRASE (16+ characters). Never send this passphrase through chat.');
}
