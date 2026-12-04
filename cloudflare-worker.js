const ALLOWED_ORIGIN = "https://ankitseervi734-wq.github.io";
const APP_URL = "https://ankitseervi734-wq.github.io/seeru-neet-command-center/";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
let cachedGoogleToken = "";
let cachedGoogleTokenExpiry = 0;

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin === ALLOWED_ORIGIN ? ALLOWED_ORIGIN : "null",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(data, status = 200, origin = "") {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", ...cors(origin) }
  });
}
function isAuthorized(request, env) {
  const expected = env.SEERU_API_TOKEN;
  const received = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!expected || !received || received.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ received.charCodeAt(i);
  return diff === 0;
}
function b64url(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=/g, "").replace(/\\+/g, "-").replace(/\\//g, "_");
}
function pemToBytes(pem) {
  const body = pem.replace(/-----BEGIN PRIVATE KEY-----/g, "").replace(/-----END PRIVATE KEY-----/g, "").replace(/\\s/g, "");
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
async function googleAccessToken(env) {
  const now = Math.floor(Date.now() / 1000);
  if (cachedGoogleToken && cachedGoogleTokenExpiry > now + 120) return cachedGoogleToken;
  if (!env.FIREBASE_SERVICE_ACCOUNT_JSON) throw new Error("FIREBASE_SERVICE_ACCOUNT_JSON secret is missing");
  const service = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if (!service.client_email || !service.private_key || !service.project_id) {
    throw new Error("Firebase service account JSON is missing client_email, private_key, or project_id");
  }
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: service.client_email,
    scope: GOOGLE_SCOPE,
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600
  }));
  const unsigned = header + "." + claim;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToBytes(service.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  const assertion = unsigned + "." + b64url(signature);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion
    })
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) {
    throw new Error("Google OAuth failed: " + (result.error_description || result.error || response.status));
  }
  cachedGoogleToken = result.access_token;
  cachedGoogleTokenExpiry = now + Number(result.expires_in || 3600);
  return cachedGoogleToken;
}
async function sendFcm(env, token, title, body) {
  const service = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON);
  const accessToken = await googleAccessToken(env);
  const response = await fetch(
    "https://fcm.googleapis.com/v1/projects/" + encodeURIComponent(service.project_id) + "/messages:send",
    {
      method: "POST",
      headers: {
        "Authorization": "Bearer " + accessToken,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body },
          webpush: {
            notification: {
              icon: APP_URL + "SEERU_GitHub_Pages_Upload/icons/icon-192.png",
              tag: "seeru-study-reminder"
            },
            fcm_options: { link: APP_URL }
          }
        }
      })
    }
  );
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = JSON.stringify(result);
    const error = new Error("FCM send failed (" + response.status + "): " + detail);
    error.status = response.status;
    error.detail = detail;
    throw error;
  }
  return result;
}
async function handleRequest(request, env) {
  const origin = request.headers.get("Origin") || "";
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (origin !== ALLOWED_ORIGIN) return json({ ok: false, error: "Origin not allowed" }, 403, origin);
  const url = new URL(request.url);
  if (url.pathname === "/api/health" && request.method === "GET") {
    return json({ ok: true, service: "SEERU Push Scheduler", plan: "Cloudflare Workers Free compatible" }, 200, origin);
  }
  if (!isAuthorized(request, env)) return json({ ok: false, error: "Unauthorized. Check the API token in SEERU settings." }, 401, origin);
  if (!env.SCHEDULES) return json({ ok: false, error: "SCHEDULES KV binding is missing." }, 503, origin);
  if (url.pathname === "/api/status" && request.method === "GET") {
    const token = await env.SCHEDULES.get("device-token");
    const list = JSON.parse(await env.SCHEDULES.get("reminders") || "[]");
    return json({ ok: true, deviceConnected: !!token, pendingReminders: list.length }, 200, origin);
  }
  if (url.pathname === "/api/sync" && request.method === "POST") {
    let input;
    try { input = await request.json(); } catch { return json({ ok: false, error: "Invalid JSON body." }, 400, origin); }
    if (typeof input.token !== "string" || input.token.length < 40 || !Array.isArray(input.reminders)) {
      return json({ ok: false, error: "A valid FCM token and reminders array are required." }, 400, origin);
    }
    if (input.reminders.length > 300) return json({ ok: false, error: "Maximum 300 reminders per sync." }, 413, origin);
    const now = Date.now();
    const reminders = [];
    for (const item of input.reminders) {
      if (!item || typeof item.id !== "string" || typeof item.title !== "string" ||
          typeof item.body !== "string" || !Number.isFinite(Number(item.at))) continue;
      const at = Number(item.at);
      if (at < now - 60_000 || at > now + 90 * 24 * 60 * 60 * 1000) continue;
      reminders.push({
        id: item.id.slice(0, 120),
        title: item.title.slice(0, 100),
        body: item.body.slice(0, 220),
        at
      });
    }
    await env.SCHEDULES.put("device-token", input.token);
    await env.SCHEDULES.put("reminders", JSON.stringify(reminders));
    return json({ ok: true, synced: reminders.length, message: "Device and reminders synced." }, 200, origin);
  }
  if (url.pathname === "/api/test" && request.method === "POST") {
    const token = await env.SCHEDULES.get("device-token");
    if (!token) return json({ ok: false, error: "No device token yet. Run Sync from SEERU first." }, 409, origin);
    try {
      await sendFcm(env, token, "SEERU · Cloud push connected", "Your free background push connection is working.");
      return json({ ok: true, message: "Test push sent to this device." }, 200, origin);
    } catch (error) {
      return json({ ok: false, error: error.message }, 502, origin);
    }
  }
  if (url.pathname === "/api/sync" && request.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405, origin);
  return json({ ok: false, error: "Route not found" }, 404, origin);
}

async function runScheduler(env) {
  if (!env.SCHEDULES) return;
  const token = await env.SCHEDULES.get("device-token");
  if (!token) return;
  let reminders = JSON.parse(await env.SCHEDULES.get("reminders") || "[]");
  if (!reminders.length) return;
  const now = Date.now();
  const keep = [];
  let changed = false;
  let sent = 0;
  for (const reminder of reminders) {
    if (Number(reminder.at) > now) {
      keep.push(reminder);
      continue;
    }
    if (now - Number(reminder.at) > 15 * 60 * 1000) {
      changed = true;
      continue;
    }
    try {
      await sendFcm(env, token, reminder.title, reminder.body);
      sent++;
      changed = true;
    } catch (error) {
      console.error("SEERU reminder send failed:", error.message);
      if (error.status === 404 || error.detail?.includes("UNREGISTERED")) {
        await env.SCHEDULES.delete("device-token");
        return;
      }
      keep.push(reminder);
    }
  }
  if (changed) await env.SCHEDULES.put("reminders", JSON.stringify(keep));
  if (sent) console.log("SEERU reminders sent:", sent);
}

export default {
  async fetch(request, env) {
    try {
      return await handleRequest(request, env);
    } catch (error) {
      console.error("SEERU Worker error:", error);
      const origin = request.headers.get("Origin") || "";
      return json({ ok: false, error: error.message || "Internal error" }, 500, origin);
    }
  },
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(runScheduler(env));
  }
};
