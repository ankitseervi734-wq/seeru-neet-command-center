const cors = {
  "Access-Control-Allow-Origin": "https://ankitseervi734-wq.github.io",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Vary": "Origin"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers:{...cors,"Content-Type":"application/json"}});
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,"").replace(/\\+/g,"-").replace(/\\//g,"_");
const enc = s => new TextEncoder().encode(s);
async function accessToken(env) {
  const cached = await env.REMINDERS.get("oauth:token", "json");
  if (cached && cached.exp > Date.now()+60000) return cached.token;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now()/1000);
  const head = b64u(enc(JSON.stringify({alg:"RS256",typ:"JWT"})));
  const claim = b64u(enc(JSON.stringify({iss:sa.client_email,scope:"https://www.googleapis.com/auth/firebase.messaging",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600})));
  const unsigned = head+"."+claim;
  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\\s/g,"");
  const binary = Uint8Array.from(atob(pem), c=>c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8",binary,{name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5",key,enc(unsigned));
  const assertion = unsigned+"."+b64u(sig);
  const res = await fetch("https://oauth2.googleapis.com/token",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer",assertion})});
  const data = await res.json();
  if(!res.ok) throw new Error(data.error_description || data.error || "Google OAuth token failed");
  await env.REMINDERS.put("oauth:token",JSON.stringify({token:data.access_token,exp:Date.now()+Math.max(60,(data.expires_in||3600)-120)*1000}),{expirationTtl:3500});
  return data.access_token;
}
async function sendPush(env, token, title, body, reminderId) {
  const bearer = await accessToken(env);
  const res = await fetch("https://fcm.googleapis.com/v1/projects/"+env.FIREBASE_PROJECT_ID+"/messages:send",{
    method:"POST",headers:{"Authorization":"Bearer "+bearer,"Content-Type":"application/json"},
    body:JSON.stringify({message:{token,notification:{title,body},webpush:{notification:{title,body,icon:"https://ankitseervi734-wq.github.io/seeru-neet-command-center/SEERU_GitHub_Pages_Upload/icons/icon-192.png",tag:"seeru-"+reminderId,renotify:false}}}})
  });
  if(!res.ok) throw new Error("FCM send failed: "+(await res.text()).slice(0,400));
}
async function handleRequest(request, env) {
  const origin=request.headers.get("Origin");
  if(origin && origin!=="https://ankitseervi734-wq.github.io") return json({error:"Origin not allowed"},403);
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  const url=new URL(request.url);
  if(request.method==="GET" && url.pathname==="/health") return json({ok:true,service:"SEERU push scheduler"});
  if(request.method!=="POST") return json({error:"Not found"},404);
  let data; try{data=await request.json()}catch{return json({error:"Invalid JSON"},400)}
  if(!/^[a-f0-9-]{24,80}$/i.test(data.deviceId||"")) return json({error:"Invalid deviceId"},400);
  if(url.pathname==="/register"){
    if(typeof data.token!=="string" || data.token.length<40 || data.token.length>6000) return json({error:"Invalid FCM token"},400);
    await env.REMINDERS.put("device:"+data.deviceId,JSON.stringify({token:data.token,updatedAt:Date.now()}),{expirationTtl:60*60*24*120});
    return json({ok:true});
  }
  if(url.pathname==="/reminders"){
    if(!Array.isArray(data.reminders) || data.reminders.length>100) return json({error:"Send up to 100 reminders"},400);
    const list=await env.REMINDERS.list({prefix:"job:"+data.deviceId+":"});
    for(const key of list.keys) await env.REMINDERS.delete(key.name);
    let saved=0;
    for(const r of data.reminders){
      const at=Number(r.fireAt);
      if(!r.id || !Number.isFinite(at) || at<Date.now()-60000 || at>Date.now()+1000*60*60*24*90) continue;
      const id=String(r.id).replace(/[^a-zA-Z0-9_-]/g,"").slice(0,80);
      await env.REMINDERS.put("job:"+data.deviceId+":"+id,JSON.stringify({deviceId:data.deviceId,title:String(r.title||"SEERU Study Reminder").slice(0,100),body:String(r.body||"Time for your study task.").slice(0,240),fireAt:at}),{expirationTtl:60*60*24*91});
      saved++;
    }
    return json({ok:true,saved});
  }
  return json({error:"Not found"},404);
}
async function scheduled(env) {
  const now=Date.now();
  const due=await env.REMINDERS.list({prefix:"job:",limit:1000});
  for(const item of due.keys){
    const job=await env.REMINDERS.get(item.name,"json");
    if(!job || job.fireAt>now) continue;
    const device=await env.REMINDERS.get("device:"+job.deviceId,"json");
    try{
      if(device?.token) await sendPush(env,device.token,job.title,job.body,item.name.split(":").slice(-1)[0]);
      await env.REMINDERS.delete(item.name);
    }catch(e){
      console.error("SEERU push job failed",item.name,e);
      if(String(e).includes("UNREGISTERED") || String(e).includes("NOT_FOUND")) await env.REMINDERS.delete("device:"+job.deviceId);
      await env.REMINDERS.delete(item.name);
    }
  }
}
export default {fetch:handleRequest,scheduled};
