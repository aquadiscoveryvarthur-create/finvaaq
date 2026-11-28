export function msg91Config(env=process.env){
 const selected=env.FINVA_AUTH_MODE==='msg91';
 return {selected,ready:selected&&!!env.FINVA_MSG91_AUTHKEY&&!!env.FINVA_MSG91_TEMPLATE_ID};
}
export async function msg91Otp(action,phone,code,env=process.env){
 if(!msg91Config(env).ready)throw Error('MSG91 OTP is not configured');
 const base='https://control.msg91.com/api/v5/otp';
 const url=new URL(action==='send'?base:base+'/verify');
 url.searchParams.set('mobile','91'+phone);
 if(action==='send'){
  url.searchParams.set('template_id',env.FINVA_MSG91_TEMPLATE_ID);
  url.searchParams.set('otp_length','6');url.searchParams.set('otp_expiry','5');
 }else if(action==='verify')url.searchParams.set('otp',code);
 else throw Error('Unsupported OTP action');
 const response=await fetch(url,{method:action==='send'?'POST':'GET',headers:{'authkey':env.FINVA_MSG91_AUTHKEY,'Content-Type':'application/json'},...(action==='send'?{body:'{}'}:{}),signal:AbortSignal.timeout(10000)});
 const data=await response.json().catch(()=>({}));
 if(!response.ok||data.type!=='success')throw Error(action==='send'?'Unable to send SMS code':'Invalid or expired SMS code');
 return data;
}

// FINVA seller notification. WhatsApp Cloud API only, never browser automation.
// Template must be pre-approved to match the 5 ordered parameters below.
export function whatsappConfig(env=process.env){
 // The FINVA owner chose one existing WhatsApp Business app number for manual chat sharing.
 const raw=String(env.FINVA_BUSINESS_WHATSAPP===undefined?'916301846192':env.FINVA_BUSINESS_WHATSAPP).replace(/\D/g,'');
 const businessPhone=/^91[6-9]\d{9}$/.test(raw)?raw:'';
 const autoReady=!!(businessPhone&&env.FINVA_WHATSAPP_CLOUD_TOKEN&&env.FINVA_WHATSAPP_PHONE_NUMBER_ID&&env.FINVA_WHATSAPP_TEMPLATE_NAME);
 return {businessPhone,businessReady:!!businessPhone,autoReady};
}
export async function sendFinvaBusinessNotice(bill,env=process.env){
 if(!whatsappConfig(env).autoReady)throw Error('WhatsApp Business notification is not configured');
 const items=bill.items.map(i=>i.name+' x'+i.quantity).join(', ').slice(0,400);
 const body={messaging_product:'whatsapp',to:whatsappConfig(env).businessPhone,type:'template',template:{name:env.FINVA_WHATSAPP_TEMPLATE_NAME,language:{code:env.FINVA_WHATSAPP_TEMPLATE_LANGUAGE||'en'},components:[{type:'body',parameters:[bill.reference,bill.customer,items,(bill.totalPaise/100).toFixed(2),bill.phone].map(text=>({type:'text',text:String(text)}))}]}};
 const id=String(env.FINVA_WHATSAPP_PHONE_NUMBER_ID||'');
 if(!/^\d+$/.test(id))throw Error('Invalid WhatsApp phone number id');
 const r=await fetch('https://graph.facebook.com/v23.0/'+id+'/messages',{method:'POST',headers:{'Authorization':'Bearer '+env.FINVA_WHATSAPP_CLOUD_TOKEN,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
 if(!r.ok)throw Error('WhatsApp service declined notification');
 const result=await r.json();if(!result.messages?.[0]?.id)throw Error('WhatsApp service did not confirm acceptance');
 return {accepted:true}; // Delivery receipt NOT known. Never mark as delivered.
}
