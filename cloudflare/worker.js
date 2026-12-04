const ALLOWED_ORIGIN = "https://ankitseervi734-wq.github.io";
const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Authorization,Content-Type",
  "Vary": "Origin"
};
const json = (data, status=200) => new Response(JSON.stringify(data), {status, headers:{...cors,"Content-Type":"application/json"}});
const enc = s => new TextEncoder().encode(s);
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
async function sha(value) {
  const digest = await crypto.subtle.digest("SHA-256", enc(value));
  return [...new Uint8Array(digest)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
async function accessToken(env) {
  const cached = await env.REMINDERS.get("oauth:token", "json");
  if (cached && cached.exp > Date.now()+60000) return cached.token;
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
  const now = Math.floor(Date.now()/1000);
  const head = b64u(enc(JSON.stringify({alg:"RS256",typ:"JWT"})));
  const claim = b64u(enc(JSON.stringify({iss:sa.client_email,scope:"https://www.googleapis.com/auth/firebase.messaging",aud:"https://oauth2.googleapis.com/token",iat:now,exp:now+3600})));
  const unsigned = head+"."+claim;
  const pem = sa.private_key.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g,"");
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
async function sendPush(env, token, title, body, tag) {
  const bearer = await accessToken(env);
  const res = await fetch("https://fcm.googleapis.com/v1/projects/"+env.FIREBASE_PROJECT_ID+"/messages:send",{
    method:"POST",headers:{"Authorization":"Bearer "+bearer,"Content-Type":"application/json"},
    body:JSON.stringify({message:{token,notification:{title,body},webpush:{notification:{title,body,icon:"https://ankitseervi734-wq.github.io/seeru-neet-command-center/SEERU_GitHub_Pages_Upload/icons/icon-192.png",tag:"seeru-"+tag,renotify:false}}}})
  });
  if(!res.ok) throw new Error("FCM send failed: "+(await res.text()).slice(0,400));
}
function authorized(request,env) {
  const value=(request.headers.get("Authorization")||"").trim();
  const expected=String(env.SEERU_API_TOKEN||"").trim();
  return !!expected && value==="Bearer "+expected;
}
async function handleRequest(request,env) {
  const origin=request.headers.get("Origin");
  if(origin && origin!==ALLOWED_ORIGIN) return json({error:"Origin not allowed"},403);
  if(request.method==="OPTIONS") return new Response(null,{status:204,headers:cors});
  const url=new URL(request.url);
  if(request.method==="GET" && url.pathname==="/health") return json({ok:true,service:"SEERU push scheduler"});
  if(!authorized(request,env)) {
    const expected=String(env.SEERU_API_TOKEN||"").trim();
    const auth=(request.headers.get("Authorization")||"").trim();
    const supplied=auth.startsWith("Bearer ") ? auth.slice(7) : "";
    return json({
      ok:false,
      error:"Unauthorized. Check the Worker API token.",
      diagnostics:{
        secretConfigured:!!expected,
        authorizationHeaderReceived:!!auth,
        bearerFormatValid:auth.startsWith("Bearer "),
        suppliedLength:supplied.length,
        configuredLength:expected.length
      }
    },401);
  }
  if(request.method==="GET" && url.pathname==="/api/status") return json({ok:true,service:"SEERU push scheduler",authenticated:true});
  if(request.method!=="POST") return json({error:"Not found"},404);
  let data; try{data=await request.json()}catch{return json({error:"Invalid JSON"},400)};
  if(url.pathname==="/api/sync") {
    if(typeof data.token!=="string" || data.token.length<40 || data.token.length>6000) return json({ok:false,error:"Invalid FCM token"},400);
    if(!Array.isArray(data.reminders) || data.reminders.length>300) return json({ok:false,error:"Send up to 300 reminders"},400);
    const deviceId=await sha(data.token);
    await env.REMINDERS.put("device:"+deviceId,JSON.stringify({token:data.token,updatedAt:Date.now()}),{expirationTtl:60*60*24*120});
    await env.REMINDERS.put("active-device",deviceId,{expirationTtl:60*60*24*120});
    const reminders=[];
    for(const r of data.reminders) {
      const at=Number(r.at);
      if(!r.id || !Number.isFinite(at) || at<Date.now()-60000 || at>Date.now()+90*86400000) continue;
      const id=String(r.id).replace(/[^a-zA-Z0-9_-]/g,"").slice(0,100);
      reminders.push({id,title:String(r.title||"SEERU Study Reminder").slice(0,100),body:String(r.body||"Time for your study task.").slice(0,240),at});
    }
    await env.REMINDERS.put("schedule:"+deviceId,JSON.stringify(reminders),{expirationTtl:60*60*24*91});
    return json({ok:true,synced:reminders.length});
  }
  if(url.pathname==="/api/test") {
    const deviceId=await env.REMINDERS.get("active-device");
    if(!deviceId) return json({ok:false,error:"No device registered yet. Enable notifications and sync first."},400);
    const device=await env.REMINDERS.get("device:"+deviceId,"json");
    if(!device?.token) return json({ok:false,error:"No registered FCM token found."},400);
    await sendPush(env,device.token,"SEERU cloud push test","Your free Cloudflare background push connection is working.","cloud-test");
    return json({ok:true,message:"Cloud push test sent. Check your notification centre."});
  }
  return json({error:"Not found"},404);
}
async function scheduled(controller,env,ctx) {
  const schedules=await env.REMINDERS.list({prefix:"schedule:",limit:100});
  const now=Date.now();
  for(const item of schedules.keys) {
    const deviceId=item.name.slice("schedule:".length);
    const device=await env.REMINDERS.get("device:"+deviceId,"json");
    const jobs=await env.REMINDERS.get(item.name,"json")||[];
    if(!Array.isArray(jobs)||!jobs.length) continue;
    const pending=[];
    let changed=false;
    for(const job of jobs) {
      if(Number(job.at)>now) {pending.push(job);continue;}
      changed=true;
      try {
        if(device?.token) await sendPush(env,device.token,job.title,job.body,job.id);
      } catch(error) {
        console.error("SEERU push job failed",job.id,error);
      }
    }
    if(changed) await env.REMINDERS.put(item.name,JSON.stringify(pending),{expirationTtl:60*60*24*91});
  }
}
export default {fetch:handleRequest,scheduled};
