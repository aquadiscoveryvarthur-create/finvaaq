import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID, scryptSync, timingSafeEqual, randomBytes, createHash, randomInt} from 'node:crypto';
import {msg91Config,msg91Otp,whatsappConfig} from './finva-integrations.js';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
// This phase intentionally blocks public/live deployment until durable transactions,
// webhooks, SMS compliance and secure hosting have been completed.
if(process.env.NODE_ENV==='production')throw Error('FINVA staging build: public production hosting is disabled');
const dbPath=process.env.DATA_FILE||path.join(root,'data.json');
const now=()=>new Date().toISOString();
const roles=['owner','admin','stock','packing','dispatch'];
const initial=()=>({users:[],sessions:[],products:[],categories:['Algae Eaters','Angelfish','Apistogramma','Betta','Barbs','Cichlids','Cichlids > South American','Cichlids > Central American','Cichlids > Lake Malawi','Cichlids > Lake Tanganyika','Cichlids > Indian','Catfish','Rare Fish','Guppy','Tetras','Rainbowfish','Rasbora','Platy','Ramirezi','Nano Fish','Arowana','Discus','Goldfish','Gourami','Sharks','Native Indian','Flowerhorn'],inventory:[],movements:[],orders:[],customers:[],zones:[],packing:[],shipments:[],payments:[],complaints:[],audit:[],incidents:[]});
let db=fs.existsSync(dbPath)?JSON.parse(fs.readFileSync(dbPath,'utf8')):initial();
// Write a complete replacement before swapping files, so an interrupted write does not truncate data.json.
function persist(){
 // Durable local-test writes: write / fsync / atomic replace. PostgreSQL will
 // eventually replace this entire local JSON store for public deployment.
 const tmp=dbPath+'.'+process.pid+'.'+randomUUID()+'.tmp';
 let fd;
 try{
  fd=fs.openSync(tmp,'wx',0o600);
  fs.writeFileSync(fd,JSON.stringify(db,null,2));
  fs.fsyncSync(fd);
  fs.closeSync(fd);fd=undefined;
  fs.renameSync(tmp,dbPath);
  // Directory fsync is supported on many Unix systems; Windows may reject it.
  try{const dirfd=fs.openSync(path.dirname(dbPath),'r');try{fs.fsyncSync(dirfd)}finally{fs.closeSync(dirfd)}}catch{}
 }finally{
  if(fd!==undefined)try{fs.closeSync(fd)}catch{}
  try{fs.rmSync(tmp,{force:true})}catch{}
 }
}
// Read-only diagnostics: report potential problems, never alter warehouse records.
function inspectData(data){
 const issues=[], add=(severity,subject,details)=>{if(issues.length<150)issues.push({severity,subject:String(subject),details:String(details)})};
 const products=Array.isArray(data.products)?data.products:[],inventory=Array.isArray(data.inventory)?data.inventory:[],orders=Array.isArray(data.orders)?data.orders:[],shipments=Array.isArray(data.shipments)?data.shipments:[];
 const productMap=new Map(products.map(p=>[p.id,p]));
 const inventoryMap=new Map(inventory.map(i=>[i.productId,i]));
 const seenSku=new Set(),seenShipment=new Set();
 for(const p of products){if(seenSku.has(p.sku))add('warning',p.sku,'Duplicate fish SKU');seenSku.add(p.sku);if(!inventoryMap.has(p.id))add('warning',p.sku,'Missing inventory record')}
 const expectedReserved=new Map();
 const holding=new Set(['confirmed','stock_verification','stock_exception','packing_pending','packing_in_progress','packing_on_hold','ready_for_dispatch']);
 for(const o of orders){
  if(holding.has(o.status))for(const item of o.items||[]){if(!productMap.has(item.productId))add('warning',o.reference||o.id,'Order refers to a missing fish');expectedReserved.set(item.productId,(expectedReserved.get(item.productId)||0)+Number(item.quantity||0))}
  if(['dispatched','in_transit','delivery_exception','delivered'].includes(o.status)&&!shipments.some(s=>s.orderId===o.id))add('warning',o.reference||o.id,'Shipment record missing for dispatched order');
 }
 for(const i of inventory){
  const p=productMap.get(i.productId),name=p?.sku||String(i.productId||'Unknown');
  if(!p)add('warning',name,'Inventory refers to a missing fish');
  const counts=[i.physical,i.reserved,i.blocked];
  if(counts.some(v=>!Number.isSafeInteger(v)||v<0))add('warning',name,'Invalid inventory quantity');
  else if(i.reserved+i.blocked>i.physical)add('warning',name,'Reserved and blocked fish exceed physical stock');
  if((expectedReserved.get(i.productId)||0)!==i.reserved)add('warning',name,`Reserved stock ${i.reserved} differs from active order reservations ${expectedReserved.get(i.productId)||0}`);
 }
 for(const sh of shipments){if(seenShipment.has(sh.orderId))add('warning',sh.orderId,'Duplicate shipments for an order');seenShipment.add(sh.orderId);if(!orders.some(o=>o.id===sh.orderId))add('warning',sh.orderId,'Shipment has no matching order')}
 const warnings=issues.filter(i=>i.severity==='warning').length;
 return {ok:warnings===0,issues,issueCount:warnings,counts:{fish:products.length,stockRecords:inventory.length,orders:orders.length,shipments:shipments.length,staff:Array.isArray(data.users)?data.users.length:0,stockMovements:Array.isArray(data.movements)?data.movements.length:0,incidents:Array.isArray(data.incidents)?data.incidents.length:0}};
}

function hash(password,salt){return scryptSync(password,salt,64).toString('hex')}
function audit(user,action,entity,reason=''){db.audit.unshift({id:randomUUID(),at:now(),user:user?.email||'system',action,entity,reason})}
function respond(res,status,data){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
function parse(req){return new Promise((resolve,reject)=>{let body='';req.on('data',chunk=>{body+=chunk;if(body.length>1e6)reject(Error('Payload too large'))});req.on('end',()=>{try{resolve(body?JSON.parse(body):{})}catch{reject(Error('Invalid JSON'))}})})}
function auth(req){const token=(req.headers.authorization||'').replace(/^Bearer /,'');const session=db.sessions.find(s=>s.token===token&&Date.parse(s.expires)>Date.now());return session?db.users.find(u=>u.id===session.userId):null}
function allowed(user,scope){return user.role==='owner'||(scope==='read'&&roles.includes(user.role))||(scope==='admin'&&user.role==='admin')||(scope===user.role)}
function stock(p){const i=db.inventory.find(i=>i.productId===p.id)||{physical:0,reserved:0,blocked:0};return {...i,sellable:i.physical-i.reserved-i.blocked}}
function must(condition,message){if(!condition)throw Error(message)}
function num(x){const n=Number(x);must(Number.isSafeInteger(n)&&n>=0,'Invalid nonnegative integer');return n}
const transitions={confirmed:['stock_verification','cancelled'],stock_verification:['packing_pending','stock_exception','cancelled'],stock_exception:['stock_verification','cancelled'],packing_pending:['packing_in_progress','packing_on_hold'],packing_in_progress:['packing_on_hold','ready_for_dispatch'],packing_on_hold:['packing_in_progress','cancelled'],ready_for_dispatch:['dispatched'],dispatched:['in_transit','delivery_exception'],in_transit:['delivered','delivery_exception'],delivery_exception:['in_transit','delivered']};
// FINVA V5 Phase 2: local-only simulated OTP. Challenges and sessions expire
// and are kept in memory. No real SMS or payment processing is performed.
const customerChallenges=new Map(), customerSessions=new Map();

const digest=x=>createHash('sha256').update(x).digest('hex');
function customerPhone(req){
 const raw=String(req.headers.authorization||'');
 const token=raw.startsWith('Bearer ')?raw.slice(7):'';
 const session=customerSessions.get(digest(token));
 if(!token||!session||session.expires<Date.now())return null;
 return session.phone;
}
async function api(req,res,url){const method=req.method;const route=url.pathname;const body=['POST','PUT','PATCH'].includes(method)?await parse(req):{};
if(route.startsWith('/api/shop/payments/'))return respond(res,410,{error:'Razorpay checkout has been removed. FINVA uses manual UPI payment requests.'});
// Local prototype OTP is shown in the response intentionally, NEVER in production.
if(route==='/api/shop/config'&&method==='GET')return respond(res,200,{otpMode:msg91Config().ready?'sms':'local_test',paymentMethod:'manual_upi',businessWhatsappConfigured:whatsappConfig().businessReady,autoWhatsappConfigured:whatsappConfig().autoReady,paymentRecipient:'Aqua Discovery aquarium',paymentRecipientNote:'Aqua Discovery aquarium receives UPI payments for FINVA orders.',qrAvailable:fs.existsSync(path.join(root,'public','finva-upi-qr.png')),simulation:true});
if(route==='/api/shop/customer/request-otp'&&method==='POST'){
 const phone=String(body.phone||'').trim();
 must(/^[6-9]\d{9}$/.test(phone),'Enter a valid 10-digit Indian mobile number');
 const previous=customerChallenges.get(phone);
 must(!previous||Date.now()-previous.issued>30000,'Please wait 30 seconds before requesting another code');
 const usingSms=msg91Config().selected;
 if(usingSms)must(msg91Config().ready,'SMS OTP provider is not configured');
 if(usingSms)await msg91Otp('send',phone);
 const code=usingSms?null:String(randomInt(100000,1000000));
 customerChallenges.set(phone,{hash:code?digest(code):null,usingSms,expires:Date.now()+5*60000,attempts:0,issued:Date.now()});
 return respond(res,200,usingSms?{smsSent:true,message:'OTP sent by SMS.',expiresInSeconds:300}:{simulation:true,testOtp:code,message:'Test code generated. No SMS sent.',expiresInSeconds:300});
}
if(route==='/api/shop/customer/verify-otp'&&method==='POST'){
 const phone=String(body.phone||'').trim(),otp=String(body.otp||'').trim();
 const challenge=customerChallenges.get(phone);
 must(challenge&&challenge.expires>Date.now()&&challenge.attempts<5,'Code expired or too many attempts. Request a new code.');
 challenge.attempts++;
 must(/^\d{6}$/.test(otp),'Enter the 6-digit code');
 if(challenge.usingSms)await msg91Otp('verify',phone,otp);
 else must(challenge.hash&&timingSafeEqual(Buffer.from(challenge.hash,'hex'),Buffer.from(digest(otp),'hex')),'Incorrect test code');
 customerChallenges.delete(phone);
 const token=randomBytes(32).toString('hex');
 customerSessions.set(digest(token),{phone,expires:Date.now()+8*3600000});
 return respond(res,200,{token,phone,expiresInSeconds:28800,simulation:!challenge.usingSms});
}
if(route==='/api/shop/customer/orders'&&method==='GET'){
 const phone=customerPhone(req);if(!phone)return respond(res,401,{error:'Sign in to view your orders'});
 const orders=db.orders.filter(o=>o.phone===phone&&o.source==='customer_web_test').map(o=>({
  reference:o.reference,status:o.status,createdAt:o.createdAt,totalPaise:o.totalPaise,
  customerName:o.customer||'',address:o.address||'',pin:o.pin||'',
  deliveryFeePaise:Number.isSafeInteger(o.deliveryFeePaise)?o.deliveryFeePaise:null,
  paymentStatus:o.paymentStatus||'unknown',
  items:(o.items||[]).map(i=>({name:db.products.find(p=>p.id===i.productId)?.name||'Fish',
   quantity:i.quantity,pricePaise:Number.isSafeInteger(i.pricePaise)?i.pricePaise:null})),
  whatsappUrl:o.paymentStatus==='upi_pending'&&o.status!=='cancelled'?businessChatUrl(billForOrder(o)):null,
  events:(o.events||[]).map(e=>({at:e.at,status:e.status}))
 }));
 return respond(res,200,{orders,phone,simulation:true});
}
if(route==='/api/shop/customer/logout'&&method==='POST'){
 const token=String(req.headers.authorization||'').replace(/^Bearer /,'');
 customerSessions.delete(digest(token));return respond(res,200,{ok:true});
}
// Payment request billing and official WhatsApp Business notification.
// This is NOT a tax invoice and never claims bank settlement.
function billForOrder(o){
 const items=(o.items||[]).map(i=>{const p=db.products.find(p=>p.id===i.productId);return {name:i.productName||p?.name||'Ornamental fish',sku:i.sku||p?.sku||'',quantity:i.quantity,unitPricePaise:i.pricePaise,lineTotalPaise:i.quantity*i.pricePaise}});
 const deliveryFeePaise=Number.isSafeInteger(o.deliveryFeePaise)?o.deliveryFeePaise:0;
 return {billType:'Payment request — not a tax invoice',brand:'FINVA',tagline:'Where Aquatic Life Begins.',reference:o.reference,createdAt:o.createdAt,customer:o.customer,phone:o.phone,address:o.address,pin:o.pin,items,subtotalPaise:items.reduce((n,i)=>n+i.lineTotalPaise,0),deliveryFeePaise,totalPaise:o.totalPaise,paymentStatus:o.paymentStatus||'unknown',orderStatus:o.status||'unknown',paymentReference:o.paymentStatus==='upi_manual_verified'?String(o.paymentReference||''):null,paymentVerifiedAt:o.paymentStatus==='upi_manual_verified'?o.paymentVerifiedAt||null:null,paymentRecipient:'Aqua Discovery aquarium',paymentRecipientNote:'Aqua Discovery aquarium receives UPI payments for FINVA orders.',qrAvailable:fs.existsSync(path.join(root,'public','finva-upi-qr.png'))};
}
function businessChatUrl(bill){
 const phone=whatsappConfig().businessPhone;
 if(!phone)return null;
 const safe=(v)=>String(v??'').replace(/[\r\n\t]+/g,' ').slice(0,450);
 const items=bill.items.map(i=>`${safe(i.name)} x${i.quantity}: INR ${(i.lineTotalPaise/100).toFixed(2)}`).join('\n');
 const message=`FINVA LOCAL TEST ORDER — NO PAYMENT REQUIRED\nNot a tax invoice\nOrder: ${safe(bill.reference)}\nCustomer: ${safe(bill.customer)}\nMobile: ${safe(bill.phone)}\nFish:\n${items}\nDelivery: INR ${(bill.deliveryFeePaise/100).toFixed(2)}\nTotal: INR ${(bill.totalPaise/100).toFixed(2)}\nPIN: ${safe(bill.pin)}\nAddress: ${safe(bill.address)}\nPayment: TEST ONLY. Do not send real money. FINVA staff will verify bank transfers manually once the service is launched.`;
 return 'https://wa.me/'+phone+'?text='+encodeURIComponent(message);
}
if(route==='/api/shop/bill'&&method==='GET'){
 const phone=customerPhone(req);if(!phone)return respond(res,401,{error:'Sign in to view your bill'});
 const ref=String(url.searchParams.get('reference')||'');must(ref.length>=5&&ref.length<100,'Invalid order reference');
 const o=db.orders.find(x=>x.reference===ref&&x.phone===phone&&x.source==='customer_web_test');
 if(!o)return respond(res,404,{error:'Bill not found for this account'});
 return respond(res,200,{bill:billForOrder(o),whatsappUrl:businessChatUrl(billForOrder(o))});
}
// Customer storefront: public endpoints expose only saleable fish and approved delivery PINs.
if(route==='/api/shop/catalog'&&method==='GET'){
 const products=db.products.filter(p=>p.active&&stock(p).sellable>0).map(p=>({id:p.id,sku:p.sku,name:p.name,category:p.category,pricePaise:p.pricePaise,photo:p.photo||null,available:stock(p).sellable}));
 return respond(res,200,{products,simulation:true});
}
if(route==='/api/shop/zone'&&method==='GET'){
 const pin=String(url.searchParams.get('pin')||'');const zone=db.zones.find(z=>z.pin===pin&&z.active&&z.approved);
 return respond(res,200,{available:!!zone,area:zone?.area||'',feePaise:zone?.feePaise||0});
}
if(route==='/api/shop/orders'&&method==='POST'){
 const signedPhone=customerPhone(req);if(!signedPhone)return respond(res,401,{error:'Please sign in with mobile OTP before checkout'});
 const customer=String(body.customer||'').trim(),phone=String(body.phone||'').replace(/\s/g,''),address=String(body.address||'').trim(),pin=String(body.pin||'');
 must(customer.length>=2&&customer.length<=100,'Enter a valid customer name');must(phone===signedPhone,'Checkout mobile must match the signed-in account');must(address.length>=10&&address.length<=400,'Enter a complete delivery address');
 const zone=db.zones.find(z=>z.pin===pin&&z.active&&z.approved);must(zone,'Delivery is not available for this PIN');
 must(Array.isArray(body.items)&&body.items.length>0&&body.items.length<=30,'Select fish to order');
 const quantities=new Map();for(const x of body.items){const id=String(x.productId||''),q=num(x.quantity);must(q>0&&q<=100,'Choose a quantity between 1 and 100');quantities.set(id,(quantities.get(id)||0)+q)}
 const items=[];for(const [id,q] of quantities){must(Number.isSafeInteger(q)&&q<=100,'Too many fish requested');const p=db.products.find(p=>p.id===id&&p.active);must(p,'Fish no longer available');const i=db.inventory.find(i=>i.productId===id);must(i&&i.physical-i.reserved-i.blocked>=q,'Insufficient stock for '+p.name);items.push({productId:id,quantity:q,pricePaise:p.pricePaise,productName:p.name,sku:p.sku})}
 const subtotal=items.reduce((sum,x)=>sum+x.quantity*x.pricePaise,0);must(Number.isSafeInteger(subtotal+zone.feePaise),'Invalid order total');
 for(const item of items)db.inventory.find(i=>i.productId===item.productId).reserved+=item.quantity;
 const o={id:randomUUID(),reference:'AQ-'+Date.now()+'-'+randomBytes(2).toString('hex'),customer,phone,address,pin,items,status:'stock_verification',totalPaise:subtotal+zone.feePaise,deliveryFeePaise:zone.feePaise,paymentStatus:'upi_pending',paymentMethod:'manual_upi',whatsappStatus:'not_configured',source:'customer_web_test',createdAt:now(),events:[{at:now(),status:'stock_verification',by:'customer website',reason:'Payment request bill created; awaiting manual UPI verification'}]};
 db.orders.unshift(o);audit(null,'customer_upi_payment_request',o.reference,'Payment request created, awaiting bank verification; fish reserved');persist();
 // Manual only: the customer decides whether to open WhatsApp and press Send.
 // No automatic Business API messages are sent, and no payments are claimed.
 const bill=billForOrder(o);
 return respond(res,201,{reference:o.reference,status:o.status,totalPaise:o.totalPaise,paymentStatus:o.paymentStatus,whatsappUrl:businessChatUrl(bill),whatsappStatus:o.whatsappStatus,simulation:true});
}
if(route==='/api/shop/track'&&method==='POST'){
 const reference=String(body.reference||'').trim(),phone=String(body.phone||'').replace(/\s/g,'');
 must(reference.length>=6&&reference.length<=80&&/^[6-9]\d{9}$/.test(phone),'Valid order reference and mobile number required');
 const o=db.orders.find(x=>x.reference===reference&&x.phone===phone&&x.source==='customer_web_test');
 if(!o)return respond(res,404,{error:'Order not found for these details'});
 return respond(res,200,{reference:o.reference,status:o.status,createdAt:o.createdAt,events:(o.events||[]).map(e=>({at:e.at,status:e.status})),simulation:true});
}
if(route==='/api/setup'&&method==='POST'){must(db.users.length===0,'Setup already completed');must(body.email&&String(body.password||'').length>=12,'Email and password of at least 12 characters required');const salt=randomBytes(16).toString('hex');db.users.push({id:randomUUID(),email:String(body.email).toLowerCase(),role:'owner',salt,hash:hash(body.password,salt)});audit(null,'setup','owner');persist();return respond(res,201,{ok:true})}
if(route==='/api/login'&&method==='POST'){const u=db.users.find(u=>u.email===String(body.email||'').toLowerCase());must(u&&timingSafeEqual(Buffer.from(u.hash,'hex'),Buffer.from(hash(String(body.password||''),u.salt),'hex')),'Invalid credentials');const token=randomBytes(32).toString('hex');db.sessions.push({token,userId:u.id,expires:new Date(Date.now()+8*3600000).toISOString()});persist();return respond(res,200,{token,role:u.role,email:u.email})}
const user=auth(req);if(!user)return respond(res,401,{error:'Authentication required'});
if(route==='/api/me')return respond(res,200,{email:user.email,role:user.role});

// Phase 10 — private owner-only backup and non-destructive data safety checks.
if(route==='/api/safety/diagnostics'&&method==='GET'){
 must(user.role==='owner','Owner permission required');
 const result=inspectData(db),st=fs.existsSync(dbPath)?fs.statSync(dbPath):null;
 return respond(res,200,{...result,checkedAt:now(),database:{exists:!!st,bytes:st?.size||0,modifiedAt:st?.mtime.toISOString()||null},simulation:true});
}
if(route==='/api/safety/backup'&&method==='GET'){
 must(user.role==='owner','Owner permission required');
 audit(user,'backup_export','database','Owner downloaded confidential backup (no active sessions)');persist();
 const backup={format:'aquaops-private-backup-v1',createdAt:now(),notes:'Confidential full test database, includes password hashes but no live login sessions. Restore offline only.',data:{...db,sessions:[]}};
 const filename='aquaops-private-backup-'+now().slice(0,10)+'.json';
 res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':`attachment; filename="${filename}"`,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
 return res.end(JSON.stringify(backup,null,2));
}

// Phase 11 — warehouse incident register. Notes do not alter orders or inventory.
const incidentTypes={stock:['stock_shortage','fish_health','inventory_discrepancy'],packing:['packing_quality','bag_oxygen','packing_delay'],dispatch:['carrier_delay','delivery_issue','handover_problem']};
const management=['owner','admin'].includes(user.role);
const teamForType=type=>Object.entries(incidentTypes).find(([,types])=>types.includes(type))?.[0];
const teamOrderStatuses={stock:['stock_verification','stock_exception'],packing:['packing_pending','packing_in_progress','packing_on_hold'],dispatch:['ready_for_dispatch','dispatched','in_transit','delivery_exception']};
const incidentRows=()=>Array.isArray(db.incidents)?db.incidents:[];
if(route==='/api/incidents/context'&&method==='GET'){
 const valid=management?db.orders:db.orders.filter(o=>(teamOrderStatuses[user.role]||[]).includes(o.status));
 return respond(res,200,{types:management?incidentTypes:{[user.role]:incidentTypes[user.role]||[]},orders:valid.map(o=>({id:o.id,reference:o.reference,status:o.status})),canResolve:management,simulation:true});
}
if(route==='/api/incidents'&&method==='GET'){
 const rows=incidentRows().filter(x=>management||x.team===user.role||x.createdBy===user.email);
 return respond(res,200,{incidents:rows,counts:{total:rows.length,open:rows.filter(x=>x.status==='open').length,high:rows.filter(x=>x.status==='open'&&x.priority==='high').length},simulation:true});
}
if(route==='/api/incidents'&&method==='POST'){
 const type=String(body.type||''),team=teamForType(type),priority=String(body.priority||'normal');
 must(team&&(management||team===user.role),'Incident category is not permitted for this role');
 must(['normal','high'].includes(priority),'Invalid priority');
 const note=String(body.note||'').trim();must(note.length>=8&&note.length<=500,'Incident notes must be 8–500 characters');
 const orderId=body.orderId?String(body.orderId):null;
 const order=orderId?db.orders.find(o=>o.id===orderId):null;
 must(!orderId||order,'Linked order not found');
 if(order&&!management)must((teamOrderStatuses[user.role]||[]).includes(order.status),'Order is not currently assigned to your team');
 const row={id:randomUUID(),type,team,priority,note,orderId,orderReference:order?.reference||null,status:'open',createdAt:now(),createdBy:user.email,resolvedAt:null,resolvedBy:null,resolutionNote:null};
 db.incidents??=[];db.incidents.unshift(row);
 audit(user,'incident_created',row.orderReference||row.type,`${row.type} (${row.priority})`);persist();return respond(res,201,row);
}
if(route.startsWith('/api/incidents/')&&route.endsWith('/resolve')&&method==='POST'){
 must(management,'Manager permission required');
 const id=route.split('/')[3],row=incidentRows().find(x=>x.id===id);must(row,'Incident not found');
 must(row.status==='open','Incident already resolved');
 const resolutionNote=String(body.resolutionNote||'').trim();must(resolutionNote.length>=8&&resolutionNote.length<=500,'Resolution note must be 8–500 characters');
 row.status='resolved';row.resolutionNote=resolutionNote;row.resolvedAt=now();row.resolvedBy=user.email;
 audit(user,'incident_resolved',row.orderReference||row.type,resolutionNote);persist();return respond(res,200,row);
}

// Phase 8: computed, read-only in-app reminders. No external messaging or persistent alert queue.
if(route==='/api/notifications'&&method==='GET'){
 const scope=user.role, management=['owner','admin'].includes(scope), current=Date.now();
 const visible=status=>management||(scope==='stock'&&['stock_verification','stock_exception'].includes(status))||(scope==='packing'&&['packing_pending','packing_in_progress','packing_on_hold'].includes(status))||(scope==='dispatch'&&['ready_for_dispatch','dispatched','in_transit','delivery_exception'].includes(status));
 const severity=(hours,limit)=>hours>=limit*2?'urgent':hours>=limit?'overdue':'pending';
 const titles={stock_verification:'Picking required',stock_exception:'Stock exception',packing_pending:'Packing required',packing_in_progress:'Packing in progress',packing_on_hold:'Packing on hold',ready_for_dispatch:'Ready to dispatch',dispatched:'Shipment handover pending',in_transit:'Delivery in progress',delivery_exception:'Delivery exception'};
 const limits={stock_verification:2,stock_exception:1,packing_pending:2,packing_in_progress:2,packing_on_hold:1,ready_for_dispatch:2,dispatched:2,in_transit:8,delivery_exception:1};
 const alerts=db.orders.filter(o=>visible(o.status)&&titles[o.status]).map(o=>{
  const last=(o.events||[]).filter(e=>e.status===o.status).at(-1)?.at||o.createdAt;
  const elapsed=Math.max(0,(current-Date.parse(last||now()))/3600000);
  return {id:o.id,reference:o.reference,status:o.status,title:titles[o.status],severity:severity(elapsed,limits[o.status]),ageHours:Math.round(elapsed*10)/10,customer:management?o.customer:null,updatedAt:last};
 });
 if(management||scope==='stock')for(const p of db.products){if(!p.active)continue;const i=stock(p),threshold=Number(p.lowStock)||0;if(i.sellable<=threshold)alerts.push({id:'stock:'+p.id,reference:p.sku,status:'low_stock',title:'Low stock: '+p.name,severity:i.sellable===0?'urgent':'overdue',ageHours:null,customer:null,updatedAt:null,available:i.sellable,threshold})}
 const priority={urgent:0,overdue:1,pending:2};alerts.sort((a,b)=>priority[a.severity]-priority[b.severity]||(b.ageHours||0)-(a.ageHours||0));
 return respond(res,200,{simulation:true,generatedAt:now(),counts:{total:alerts.length,urgent:alerts.filter(a=>a.severity==='urgent').length,overdue:alerts.filter(a=>a.severity==='overdue').length},alerts});
}
// Phase 9: read-only management visibility; derived from existing order, shipment and audit records.
if(route==='/api/operations/overview'&&method==='GET'){
 must(allowed(user,'admin'),'Admin permission required');
 const active=db.orders.filter(o=>!['delivered','cancelled'].includes(o.status));
 const exceptions=active.filter(o=>['stock_exception','packing_on_hold','delivery_exception'].includes(o.status));
 const shipmentsByOrder=new Map(db.shipments.map(s=>[s.orderId,s]));
 const stageCounts={};for(const o of active)stageCounts[o.status]=(stageCounts[o.status]||0)+1;
 const rows=db.orders.map(o=>{const shipment=shipmentsByOrder.get(o.id),last=(o.events||[]).at(-1),changed=last?.at||o.createdAt;
  const elapsed=Math.max(0,(Date.now()-Date.parse(changed||now()))/3600000);
  return {id:o.id,reference:o.reference,customer:o.customer,pin:o.pin,status:o.status,createdAt:o.createdAt,lastChangedAt:changed,stageHours:Math.round(elapsed*10)/10,tracking:shipment?.tracking||'',carrier:shipment?.carrier||'',assignedTo:shipment?.assignedTo||'',deliveredAt:shipment?.deliveredAt||'',proofOfDelivery:shipment?.proofOfDelivery||'',events:(o.events||[]).map(e=>({at:e.at,status:e.status,by:e.by,reason:e.reason}))};
 });
 const counts={total:db.orders.length,active:active.length,exceptions:exceptions.length,delivered:db.orders.filter(o=>o.status==='delivered').length,cancelled:db.orders.filter(o=>o.status==='cancelled').length};
 const productivity={};for(const o of db.orders)for(const e of o.events||[]){const by=e.by||'unknown';if(by==='system')continue;const r=productivity[by]||(productivity[by]={email:by,picking:0,packing:0,dispatch:0,delivery:0});if(e.status==='packing_pending')r.picking++;if(e.status==='ready_for_dispatch')r.packing++;if(e.status==='dispatched')r.dispatch++;if(e.status==='delivered')r.delivery++}
 return respond(res,200,{simulation:true,counts,stageCounts,orders:rows,exceptions:rows.filter(o=>['stock_exception','packing_on_hold','delivery_exception'].includes(o.status)),productivity:Object.values(productivity).sort((a,b)=>a.email.localeCompare(b.email))});
}
if(route==='/api/dashboard'){return respond(res,200,{orders:db.orders.length,awaitingStock:db.orders.filter(o=>o.status==='stock_verification').length,awaitingPacking:db.orders.filter(o=>o.status.startsWith('packing_')).length,readyToDispatch:db.orders.filter(o=>o.status==='ready_for_dispatch').length,lowStock:db.products.filter(p=>p.active&&stock(p).sellable<=p.lowStock).length,cancelled:db.orders.filter(o=>o.status==='cancelled').length,delivered:db.orders.filter(o=>o.status==='delivered').length,inTransit:db.orders.filter(o=>o.status==='in_transit').length})}
// Phase 6: read-only reports, restricted to management; no payment is inferred from test orders.
if(route==='/api/reports/summary'&&method==='GET'){
 must(allowed(user,'admin'),'Admin permission required');
 const from=url.searchParams.get('from')||'',to=url.searchParams.get('to')||'';
 must(!from||/^\d{4}-\d{2}-\d{2}$/.test(from),'Invalid from date');must(!to||/^\d{4}-\d{2}-\d{2}$/.test(to),'Invalid to date');must(!from||!to||from<=to,'Date range reversed');
 const within=v=>{const d=String(v||'').slice(0,10);return (!from||d>=from)&&(!to||d<=to)};
 const orders=db.orders.filter(o=>within(o.createdAt)),moves=db.movements.filter(m=>within(m.at)),events=db.audit.filter(a=>within(a.at));
 const counts={};for(const o of orders)counts[o.status]=(counts[o.status]||0)+1;
 const fish={};for(const o of orders)for(const item of o.items||[]){const p=db.products.find(p=>p.id===item.productId);const k=p?.sku||item.productId;const v=fish[k]||(fish[k]={sku:k,name:p?.name||'Unknown fish',ordered:0,delivered:0});v.ordered+=item.quantity;if(o.status==='delivered')v.delivered+=item.quantity}
 const staff={};for(const a of events){if(!a.user||a.user==='system')continue;const k=a.user;const v=staff[k]||(staff[k]={email:k,actions:0,picking:0,packing:0,dispatch:0});v.actions++;if(a.action==='status'){if(/pick/i.test(a.reason||''))v.picking++;if(/pack/i.test(a.reason||''))v.packing++;if(/dispatch|ship|transit|deliver/i.test(a.reason||''))v.dispatch++}}
 const inventory=db.products.map(p=>({sku:p.sku,name:p.name,...stock(p)}));
 return respond(res,200,{from,to,simulation:true,orderCount:orders.length,statusCounts:counts,testOrderValuePaise:orders.reduce((n,o)=>n+(Number(o.totalPaise)||0),0),deliveredOrderValuePaise:orders.filter(o=>o.status==='delivered').reduce((n,o)=>n+(Number(o.totalPaise)||0),0),verifiedRevenuePaise:null,inventory,fish:Object.values(fish),movements:moves.map(m=>({at:m.at,sku:db.products.find(p=>p.id===m.productId)?.sku||m.productId,type:m.type,quantity:m.quantity,reason:m.reason,by:m.by})),staff:Object.values(staff),orders:orders.map(o=>({reference:o.reference,createdAt:o.createdAt,customer:o.customer,status:o.status,totalPaise:o.totalPaise})),audit:events.map(a=>({at:a.at,user:a.user,action:a.action,entity:a.entity,reason:a.reason}))});
}
const collections={'products':'products','categories':'categories','orders':'orders','customers':'customers','zones':'zones','staff':'users','payments':'payments','complaints':'complaints','audit':'audit','movements':'movements','packing':'packing','shipments':'shipments'};
const seg=route.split('/').filter(Boolean);const key=seg[1],id=seg[2];
if(method==='GET'&&key==='inventory')return respond(res,200,db.products.map(p=>({...p,...stock(p)})));
if(method==='POST'&&key==='orders'&&id&&seg[3]==='confirm-upi'){
 must(allowed(user,'admin'),'Only owner/admin can confirm UPI payments');
 const o=db.orders.find(x=>x.id===id);must(o,'Order not found');
 must(o.paymentStatus==='upi_pending','This payment request is not awaiting verification');
 must(!['cancelled','delivered'].includes(o.status),'Cannot confirm payment for a closed order');
 const utr=String(body.utr||'').trim().toUpperCase();
 must(/^[A-Z0-9-]{6,35}$/.test(utr),'Enter a UPI transaction reference (6–35 letters/digits)');
 db.payments??=[];must(!db.payments.some(p=>p.type==='upi_manual'&&p.utr===utr),'This UPI reference is already recorded');
 must(body.bankChecked===true,'Confirm that you checked receipt in your bank account');
 db.payments??=[];
 db.payments.unshift({id:randomUUID(),type:'upi_manual',orderId:o.id,amountPaise:o.totalPaise,utr,status:'staff_verified',verifiedBy:user.email,verifiedAt:now()});
 o.paymentStatus='upi_manual_verified';o.paymentReference=utr;o.paymentVerifiedAt=now();o.paymentVerifiedBy=user.email;
 audit(user,'upi_manual_payment_verified',o.reference,`Manual bank confirmation reference ${utr}`);
 persist();return respond(res,200,{reference:o.reference,paymentStatus:o.paymentStatus,verifiedAt:o.paymentVerifiedAt});
}
if(method==='GET'&&key==='orders'&&id&&seg[3]==='history'){const o=db.orders.find(x=>x.id===id);must(o,'Order not found');return respond(res,200,{order:o,shipment:db.shipments.find(x=>x.orderId===id)||null,packing:db.packing.filter(x=>x.orderId===id)})}
// Phase 4: cancellation is restricted to unshipped orders; reserved stock is released once.
if(method==='POST'&&key==='orders'&&id&&seg[3]==='cancel'){
 must(allowed(user,'admin'),'Admin permission required');const o=db.orders.find(x=>x.id===id);must(o,'Order not found');
 must(['confirmed','stock_verification','stock_exception','packing_pending','packing_in_progress','packing_on_hold','ready_for_dispatch'].includes(o.status),'Cannot cancel a shipped or completed order');
 must(!db.shipments.some(x=>x.orderId===id),'Already shipped');const reason=String(body.reason||'').trim();must(reason.length>=5,'Cancellation reason required (5+ characters)');
 for(const item of o.items){const i=db.inventory.find(x=>x.productId===item.productId);must(i&&i.reserved>=item.quantity,'Inventory reservation mismatch')}
 for(const item of o.items)db.inventory.find(x=>x.productId===item.productId).reserved-=item.quantity;
 if(o.paymentStatus==='upi_pending')o.paymentStatus='upi_cancelled_unpaid';o.status='cancelled';o.events??=[];o.events.push({at:now(),status:'cancelled',by:user.email,reason});audit(user,'cancel',o.reference,reason);persist();return respond(res,200,o)
}
// Refund requests are bookkeeping only: no money is transferred by this prototype.
if(method==='POST'&&key==='orders'&&id&&seg[3]==='refunds'){
 must(allowed(user,'admin'),'Admin permission required');const o=db.orders.find(x=>x.id===id);must(o,'Order not found');
 must(['cancelled','delivered','delivery_exception'].includes(o.status),'Refund request not permitted for this order status');
 const amountPaise=num(body.amountPaise),reason=String(body.reason||'').trim();must(amountPaise>0&&reason.length>=5,'Positive refund amount and reason required');
 const existing=db.payments.filter(x=>x.orderId===id&&x.type==='refund'&&x.status!=='rejected');
 must(existing.reduce((a,x)=>a+x.amountPaise,0)+amountPaise<=o.totalPaise,'Refund requests exceed order total');
 const r={id:randomUUID(),type:'refund',orderId:id,amountPaise,reason,status:'requested',createdAt:now(),requestedBy:user.email};db.payments.unshift(r);audit(user,'refund_requested',o.reference,reason);persist();return respond(res,201,r)
}
if(method==='PATCH'&&key==='refunds'&&id){must(allowed(user,'admin'),'Admin permission required');const r=db.payments.find(x=>x.id===id&&x.type==='refund');must(r,'Refund request not found');must(r.status==='requested','Refund already reviewed');must(['approved','rejected'].includes(body.status),'Invalid review status');r.status=body.status;r.reviewedBy=user.email;r.reviewedAt=now();r.reviewNote=String(body.reason||'');audit(user,'refund_'+r.status,r.orderId,r.reviewNote);persist();return respond(res,200,r)}
if(method==='GET'&&['staff','audit','payments'].includes(key))must(allowed(user,'admin')||(key==='staff'&&user.role==='owner'),'Admin permission required');
if(method==='GET'&&collections[key]){let rows=db[collections[key]];if(key==='staff')rows=rows.map(({id,email,role})=>({id,email,role}));return respond(res,200,rows)}
if(method==='POST'&&key==='staff'&&seg.length===2){must(user.role==='owner','Owner permission required');must(roles.includes(body.role)&&body.role!=='owner','Invalid role');must(String(body.password||'').length>=12,'Password too short');body.email=String(body.email||'').trim().toLowerCase();must(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email),'Valid email required');must(!db.users.some(u=>u.email===body.email),'Email exists');const salt=randomBytes(16).toString('hex');db.users.push({id:randomUUID(),email:body.email,role:body.role,salt,hash:hash(body.password,salt)});audit(user,'create','staff');persist();return respond(res,201,{ok:true})}
if(method==='PATCH'&&key==='staff'&&id){must(user.role==='owner','Owner permission required');const target=db.users.find(u=>u.id===id);must(target,'Staff account not found');must(target.role!=='owner','Owner account cannot be modified here');if('role' in body){must(['admin','stock','packing','dispatch'].includes(body.role),'Invalid role');target.role=body.role}if('password' in body){must(String(body.password).length>=12,'Password must be 12+ characters');target.salt=randomBytes(16).toString('hex');target.hash=hash(body.password,target.salt)}db.sessions=db.sessions.filter(s=>s.userId!==id);audit(user,'staff_updated',target.email,'Role/password changed; sessions revoked');persist();return respond(res,200,{id:target.id,email:target.email,role:target.role})}
if(method==='POST'&&key==='products'&&seg.length===2){must(allowed(user,'admin'),'Admin permission required');must(body.name&&body.sku&&num(body.pricePaise)>=0,'Name, SKU and price required');must(!db.products.some(p=>p.sku===body.sku),'SKU exists');const p={id:randomUUID(),sku:String(body.sku),name:String(body.name),category:String(body.category||'Community Fish'),pricePaise:num(body.pricePaise),lowStock:num(body.lowStock||0),active:true};db.products.push(p);db.inventory.push({productId:p.id,physical:0,reserved:0,blocked:0});audit(user,'create',p.sku);persist();return respond(res,201,p)}
if(method==='PATCH'&&key==='products'&&id&&seg[3]==='photo'){must(allowed(user,'admin'),'Admin permission required');const p=db.products.find(p=>p.id===id);must(p,'Product not found');const value=String(body.photo||'');must(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value),'JPEG, PNG or WebP photo required');const bytes=Buffer.from(value.split(',')[1],'base64');must(bytes.length<=450000&&bytes.length>0,'Photo must be 450 KB or less');const mime=value.slice(5,value.indexOf(';'));const valid=(mime==='image/jpeg'&&bytes[0]===255&&bytes[1]===216)||(mime==='image/png'&&bytes.subarray(0,4).toString('hex')==='89504e47')||(mime==='image/webp'&&bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP');must(valid,'Invalid image file');p.photo=value;audit(user,'photo_updated',p.sku);persist();return respond(res,200,{ok:true})}
if(method==='PATCH'&&key==='products'&&id){must(allowed(user,'admin'),'Admin permission required');const p=db.products.find(p=>p.id===id);must(p,'Product not found');for(const k of ['name','category','active'])if(k in body)p[k]=body[k];if('pricePaise'in body)p.pricePaise=num(body.pricePaise);if('lowStock'in body){must(Number.isSafeInteger(Number(body.lowStock))&&Number(body.lowStock)>=0,'Low-stock threshold must be a nonnegative whole number');p.lowStock=Number(body.lowStock);}audit(user,'update',p.sku,String(body.reason||''));persist();return respond(res,200,p)}
if(method==='POST'&&key==='inventory'&&seg[2]==='movement'){must(allowed(user,'stock')||allowed(user,'admin'),'Stock permission required');const p=db.products.find(p=>p.id===body.productId);must(p,'Product not found');const i=db.inventory.find(i=>i.productId===p.id),q=num(body.quantity);must(q>0&&body.reason,'Positive quantity and reason required');const type=body.type;must(['receive','block','release','writeoff'].includes(type),'Invalid movement');if(type==='receive'){must(Number.isSafeInteger(i.physical+q),'Stock quantity overflow');i.physical+=q;}if(type==='block'){must(i.physical-i.reserved-i.blocked>=q,'Insufficient sellable stock');i.blocked+=q}if(type==='release'){must(i.blocked>=q,'Insufficient blocked stock');i.blocked-=q}if(type==='writeoff'){must(i.physical-i.reserved>=q,'Reserved stock cannot be written off');i.physical-=q;i.blocked=Math.min(i.blocked,i.physical-i.reserved)}db.movements.unshift({id:randomUUID(),productId:p.id,type,quantity:q,reason:body.reason,at:now(),by:user.email});audit(user,type,p.sku,body.reason);persist();return respond(res,201,stock(p))}
if(method==='POST'&&key==='orders'&&seg.length===2){must(allowed(user,'admin'),'Admin permission required');must(body.customer&&Array.isArray(body.items)&&body.items.length,'Customer and items required');const zone=db.zones.find(z=>z.pin===String(body.pin)&&z.active&&z.approved);must(zone,'Unapproved delivery route');must(body.items.length<=100,'Too many order items');const items=body.items.map(x=>{const p=db.products.find(p=>p.id===x.productId&&p.active);must(p,'Product unavailable');const q=num(x.quantity);must(q>0,'Quantity must be positive');return {productId:p.id,quantity:q,pricePaise:p.pricePaise}});for(const item of items){const i=db.inventory.find(i=>i.productId===item.productId);must(i.physical-i.reserved-i.blocked>=items.filter(x=>x.productId===item.productId).reduce((a,x)=>a+x.quantity,0),'Insufficient sellable stock')}for(const item of items){const i=db.inventory.find(i=>i.productId===item.productId);must(Number.isSafeInteger(i.reserved+item.quantity),'Reservation quantity overflow')}for(const item of items)db.inventory.find(i=>i.productId===item.productId).reserved+=item.quantity;const o={id:randomUUID(),reference:'AQ-'+Date.now(),customer:String(body.customer),pin:String(body.pin),items,status:'stock_verification',totalPaise:items.reduce((a,x)=>a+x.quantity*x.pricePaise,0)+zone.feePaise,createdAt:now(),events:[{at:now(),status:'stock_verification',by:user.email,reason:'Test order created; inventory reserved'}]};db.orders.unshift(o);audit(user,'create',o.reference,'Manual test order, not a verified customer payment');persist();return respond(res,201,o)}
if(method==='POST'&&key==='orders'&&id&&seg[3]==='transition'){const o=db.orders.find(o=>o.id===id);must(o,'Order not found');const target=body.status;must((transitions[o.status]||[]).includes(target),'Invalid order status transition');if(o.paymentStatus==='upi_pending'&&target!=='cancelled')must(false,'UPI payment pending. Owner/admin must verify bank payment before warehouse processing');const role=(o.status==='stock_verification'&&target==='packing_pending')||target==='stock_verification'||target==='stock_exception'?'stock':target.startsWith('packing_')||target==='ready_for_dispatch'?'packing':target==='dispatched'||target==='in_transit'||target==='delivered'||target==='delivery_exception'?'dispatch':'admin';must(allowed(user,role),'Insufficient permission');if(!body.reason&&!(o.status==='stock_verification'&&target==='packing_pending'))must(false,'Reason required');const transitionReason=body.reason||'Picking completed — verified by staff';if(target==='ready_for_dispatch'){must(body.checklistComplete===true&&Number.isInteger(Number(body.packageCount))&&num(body.packageCount)>0,'Packing checklist and package count required');if(body.checks)must(['health','count','water','insulation'].every(k=>body.checks[k]===true),'All packing checks required');db.packing.push({id:randomUUID(),orderId:id,packageCount:num(body.packageCount),checks:body.checks||null,at:now(),by:user.email})}if(target==='dispatched')must(body.carrierApproved===true&&body.carrier&&body.tracking,'Approved carrier and tracking required');if(target==='cancelled'){if(o.paymentStatus==='upi_pending')o.paymentStatus='upi_cancelled_unpaid';must(allowed(user,'admin'),'Admin permission required');must(!db.shipments.some(x=>x.orderId===id),'Already shipped');for(const item of o.items){const i=db.inventory.find(i=>i.productId===item.productId);must(i&&i.reserved>=item.quantity,'Inventory reservation mismatch')}for(const item of o.items)db.inventory.find(i=>i.productId===item.productId).reserved-=item.quantity}if(target==='dispatched'){must(!db.shipments.some(x=>x.orderId===id),'Order already has a shipment');for(const item of o.items){const i=db.inventory.find(i=>i.productId===item.productId);must(i&&i.reserved>=item.quantity&&i.physical>=item.quantity,'Inventory reservation mismatch')}for(const item of o.items){const i=db.inventory.find(i=>i.productId===item.productId);i.reserved-=item.quantity;i.physical-=item.quantity}db.shipments.push({id:randomUUID(),orderId:id,carrier:body.carrier,tracking:body.tracking,assignedTo:String(body.assignedTo||''),at:now(),deliveredAt:null,proofOfDelivery:null})}if(target==='delivered'){must(String(body.proofOfDelivery||'').trim().length>=3,'Delivery proof reference required');const sh=db.shipments.find(x=>x.orderId===id);must(sh,'Shipment missing');sh.deliveredAt=now();sh.proofOfDelivery=String(body.proofOfDelivery).trim().slice(0,250)}o.status=target;o.events.push({at:now(),status:target,by:user.email,reason:transitionReason});audit(user,'status',o.reference,transitionReason);persist();return respond(res,200,o)}
if(method==='POST'&&key==='zones'&&seg.length===2){must(allowed(user,'admin'),'Admin permission required');must(/^\d{6}$/.test(String(body.pin)),'Valid PIN required');const z={id:randomUUID(),pin:String(body.pin),area:String(body.area||''),feePaise:num(body.feePaise||0),active:!!body.active,approved:!!body.approved};db.zones.push(z);audit(user,'create','zone '+z.pin);persist();return respond(res,201,z)}
if(method==='PATCH'&&key==='zones'&&id){must(allowed(user,'admin'),'Admin permission required');const z=db.zones.find(z=>z.id===id);must(z,'Zone not found');for(const k of ['active','approved','area'])if(k in body)z[k]=body[k];audit(user,'update','zone '+z.pin,String(body.reason||''));persist();return respond(res,200,z)}
return respond(res,404,{error:'Endpoint not found'});
}
// V5 local security baseline: in-memory throttling of sensitive public actions.
// Resets on restart; production needs a shared limiter behind a trusted reverse proxy.
const rateBuckets=new Map();
function throttle(req,route){
 if(!['/api/login','/api/shop/orders','/api/shop/track','/api/shop/zone','/api/shop/customer/request-otp','/api/shop/customer/verify-otp','/api/shop/customer/orders','/api/shop/bill'].includes(route))return true;
 const ip=req.socket.remoteAddress||'unknown',key=ip+'|'+route,nowMs=Date.now();
 if(rateBuckets.size>5000)for(const [k,v] of rateBuckets)if(v.until<nowMs)rateBuckets.delete(k);
 let v=rateBuckets.get(key);
 if(!v||v.until<nowMs)v={count:0,until:nowMs+60000};
 v.count++;rateBuckets.set(key,v);
 const limit=route==='/api/shop/zone'?90:route==='/api/shop/orders'?12:route==='/api/shop/customer/request-otp'?8:20;
 return v.count<=limit;
}
const server=http.createServer(async(req,res)=>{try{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');const url=new URL(req.url,'http://localhost');if(url.pathname.startsWith('/api/')){if(!throttle(req,url.pathname))return respond(res,429,{error:'Too many requests. Please try again shortly.'});return await api(req,res,url)}if(req.method!=='GET')return respond(res,405,{error:'Method not allowed'});const file=url.pathname==='/'?'index.html':url.pathname==='/shop'||url.pathname==='/shop/'?'shop.html':url.pathname.slice(1);if(file.includes('..')||file.includes('\\\\')||file.startsWith('/')||file.startsWith('.'))return respond(res,403,{error:'Forbidden'});const publicRoot=path.join(root,'public');const full=path.resolve(publicRoot,file);if(!full.startsWith(publicRoot+path.sep))return respond(res,403,{error:'Forbidden'});fs.readFile(full,(err,data)=>{if(err)return respond(res,404,{error:'Not found'});res.writeHead(200,{'Content-Type':file.endsWith('.js')?'text/javascript':file.endsWith('.css')?'text/css':file.endsWith('.png')?'image/png':file.endsWith('.jpg')||file.endsWith('.jpeg')?'image/jpeg':file.endsWith('.webp')?'image/webp':file.endsWith('.svg')?'image/svg+xml':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'});res.end(data)})}catch(e){respond(res,400,{error:e.message})}});
if(process.env.NODE_ENV!=='test')server.listen(Number(process.env.PORT||3000),'127.0.0.1',()=>console.log('AquaOps admin http://127.0.0.1:'+(process.env.PORT||3000)));
export {server,inspectData};
