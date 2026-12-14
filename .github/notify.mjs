// Sends due notifications from the outbox (Firestore posts with a "due" time) via Firebase Cloud Messaging.
// Knows nothing about the rota: the app writes the reminders, this only delivers them.
// Needs the secret FCM_SA (service account JSON). Logs counts only, never names, texts or tokens.
import crypto from "node:crypto";
const sa=JSON.parse(process.env.FCM_SA||"{}");
if(!sa.client_email||!sa.private_key||!sa.project_id){console.log("FCM_SA secret not set yet");process.exit(0)}
const P=sa.project_id,DB=`https://firestore.googleapis.com/v1/projects/${P}/databases/(default)/documents`,now=Date.now(),STALE=6*3600e3;
const b64u=b=>Buffer.from(b).toString("base64url");
async function token(){const iat=Math.floor(now/1000),h=b64u(JSON.stringify({alg:"RS256",typ:"JWT"})),c=b64u(JSON.stringify({iss:sa.client_email,scope:"https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging",aud:"https://oauth2.googleapis.com/token",iat,exp:iat+3600}));
 const sig=crypto.createSign("RSA-SHA256").update(h+"."+c).sign(sa.private_key,"base64url");
 const r=await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion:h+"."+c+"."+sig})});
 const j=await r.json();if(!j.access_token)throw new Error("auth failed "+r.status);return j.access_token}
const T=await token(),H={Authorization:"Bearer "+T,"Content-Type":"application/json"};
const val=v=>v==null?null:"stringValue" in v?v.stringValue:"integerValue" in v?+v.integerValue:"doubleValue" in v?v.doubleValue:"booleanValue" in v?v.booleanValue:"nullValue" in v?null:"arrayValue" in v?(v.arrayValue.values||[]).map(val):"mapValue" in v?obj(v.mapValue.fields):null;
const obj=f=>Object.fromEntries(Object.entries(f||{}).map(([k,v])=>[k,val(v)]));
async function query(field,op,value){const r=await fetch(DB+":runQuery",{method:"POST",headers:H,body:JSON.stringify({structuredQuery:{from:[{collectionId:"posts"}],where:{fieldFilter:{field:{fieldPath:field},op,value}},limit:300}})});
 const j=await r.json();if(!Array.isArray(j))throw new Error("query failed "+r.status);return j.filter(x=>x.document).map(x=>({id:x.document.name.split("/").pop(),...obj(x.document.fields)}))}
const del=id=>fetch(`${DB}/posts/${encodeURIComponent(id)}`,{method:"DELETE",headers:H});
// Notifications sent by hand ask for a receipt (rc): instead of deleting them, mark them sent (ok = phones reached,
// -1 skipped because done, -2 too old) and move "due" far ahead so they aren't picked up again. Receipts are removed after a day.
const FAR="9000000000000000";
const mark=(id,ok)=>fetch(`${DB}/posts/${encodeURIComponent(id)}?updateMask.fieldPaths=due&updateMask.fieldPaths=sent&updateMask.fieldPaths=ok`,{method:"PATCH",headers:H,body:JSON.stringify({fields:{due:{integerValue:FAR},sent:{integerValue:String(now)},ok:{integerValue:String(ok)}}})});
const done_=(n,ok)=>n.rc?mark(n.id,ok):del(n.id);
async function exists(path){const r=await fetch(`${DB}/${path}`,{headers:H});return r.status===200?obj((await r.json()).fields):null}
if(new Date(now).getUTCMinutes()<5){const old=await query("sent","LESS_THAN_OR_EQUAL",{integerValue:String(now-864e5)});for(const n of old)if(n.kind==="ntf")await del(n.id);if(old.length)console.log("receipts cleared="+old.length)}
const due=await query("due","LESS_THAN_OR_EQUAL",{integerValue:String(now)});
if(!due.length){console.log("nothing due");process.exit(0)}
const toks=await query("kind","EQUAL",{stringValue:"push"});
let sent=0,skipped=0,stale=0,dead=0;const payCache={};
for(const n of due){
 if(n.kind!=="ntf"){continue}
 if(n.due<now-STALE){stale++;await done_(n,-2);continue}
 let skip=false;for(const k of n.skip||[])if(await exists("done/"+encodeURIComponent(k))){skip=true;break}
 if(!skip&&n.pay&&n.pay.k&&n.pay.p){const k=n.pay.k,p=n.pay.p;if(!(k in payCache))payCache[k]=await exists("settings/pay-"+encodeURIComponent(k))||{};const d=payCache[k];
  if((d.paid||{})[p]===true||(d.claim||{})[p]===true||((d.use||{})[p]||0)>=500)skip=true}
 if(skip){skipped++;await done_(n,-1);continue}
 let got=0;
 for(const t of toks.filter(t=>t.p===n.to&&t.token&&(n.type==="test"||!t.prefs||t.prefs[n.type]!==false))){
  const r=await fetch(`https://fcm.googleapis.com/v1/projects/${P}/messages:send`,{method:"POST",headers:H,body:JSON.stringify({message:{token:t.token,data:{title:String(n.title||"WG rota"),body:String(n.body||""),url:String(n.url||"#me"),tag:String(n.id)},webpush:{headers:{Urgency:"high",TTL:"43200"}}}})});
  if(r.ok){sent++;got++}else{const j=await r.json().catch(()=>({}));const code=JSON.stringify(j);if(r.status===404||/UNREGISTERED/.test(code)){dead++;await del(t.id)}else console.log("send error",r.status)}}
 await done_(n,got)}
console.log(`due=${due.length} sent=${sent} skipped=${skipped} stale=${stale} deadTokens=${dead}`);
