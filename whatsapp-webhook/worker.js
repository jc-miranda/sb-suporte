// SB Suporte — ponte WhatsApp Cloud API <-> support_tickets
// GET  /       : verificação do webhook da Meta (hub.challenge)
// POST /       : mensagens recebidas viram chamados na fila Conversas
// POST /send   : atendente logado responde pelo SB Suporte (sem WhatsApp Web)
//                exige Authorization: Bearer <sessão Supabase> de conta de suporte
//                e o secret WHATSAPP_TOKEN configurado neste Worker.
// POST /enrollment : pedido de matrícula do site da escola. Exige token do
//                Turnstile válido (secret TURNSTILE_SECRET neste Worker) e
//                grava via RPC insert_enrollment_v2 com o WORKER_RPC_SECRET.
//                Sem TURNSTILE_SECRET configurado, responde 503 (fail-closed):
//                nenhum pedido entra sem captcha conferido.

const WHATSAPP_PHONE_NUMBER_ID = "1457559500783093"; // +1 (555) 653-7155, app novo 2026-12-19

// Número BR sem o 9 (wa_id que a Meta entrega no webhook, ex. 556192167110)
// precisa ir COM o 9 no envio (5561992167110): a lista de destinatários do
// número de teste confere o formato exato e recusa com erro 131030 sem o 9.
// Em produção a Meta aceita os dois e normaliza o wa_id de volta.
function normalizeWhatsAppTo(to) {
  const d = String(to || "").replace(/\D/g, "");
  if (/^55\d{2}[6-9]\d{7}$/.test(d)) return d.slice(0, 4) + "9" + d.slice(4);
  return d;
}
const ALLOWED_ORIGINS = new Set([
  "https://sb-suporte.pages.dev",
]);
const ENROLLMENT_ORIGINS = new Set([
  "https://sb-idiomas.pages.dev",
  "https://small-school-big-english.pages.dev",
]);
const ENROLLMENT_HOSTNAMES = new Set([
  "sb-idiomas.pages.dev",
  "small-school-big-english.pages.dev",
]);
const SUPPORT_EMAILS = new Set([
  "joao.prof@sbidiomas.edu.br",
  "deborah.prof@sbidiomas.edu.br",
  "dominic.suporte@sbidiomas.edu.br",
]);

const SEC_HEADERS={"Strict-Transport-Security":"max-age=31536000; includeSubDomains","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer","Cache-Control":"no-store","Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"};
const RL=new Map();
function rateLimited(key,limit,windowMs){const now=Date.now();let a=(RL.get(key)||[]).filter(t=>now-t<windowMs);a.push(now);RL.set(key,a);if(RL.size>5000)RL.clear();return a.length>limit}
function sec(res){const h=new Headers(res.headers);for(const[k,v]of Object.entries(SEC_HEADERS))h.set(k,v);return new Response(res.body,{status:res.status,headers:h})}
async function readJsonLimited(request,max){const len=Number(request.headers.get("content-length")||0);if(len>max)throw new Error("too_large");const t=await request.text();if(t.length>max)throw new Error("too_large");return JSON.parse(t)}
async function validMetaSignature(request,env,raw){if(!env.META_APP_SECRET)return false;const sig=request.headers.get("x-hub-signature-256")||"";if(!sig.startsWith("sha256="))return false;const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(env.META_APP_SECRET),{name:"HMAC",hash:"SHA-256"},false,["sign"]);const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(raw));const hex=[...new Uint8Array(mac)].map(b=>b.toString(16).padStart(2,"0")).join("");const exp="sha256="+hex;if(exp.length!==sig.length)return false;let d=0;for(let i=0;i<exp.length;i++)d|=exp.charCodeAt(i)^sig.charCodeAt(i);return d===0}

/* ---------- Alertas de seguranca (sem servico externo) ----------
   Cada evento suspeito vira: (1) log estruturado JSON no log do Worker
   (Cloudflare > Workers > Logs, filtrar por "sb_security"), e (2) contador
   consultavel pela central em GET /security-status (exige login de
   suporte), que mostra faixa de alerta. Contadores vivem na memoria do
   isolate (zeram quando ele recicla); se um KV for ligado com o nome
   SECURITY_KV, passam a ser persistidos sem mudar codigo. Nunca loga
   token, senha ou conteudo de mensagem. */
const SEC_EVENTS=new Map();
const SEC_ALERT_TYPES=new Set(["webhook_bad_signature","webhook_secret_missing","bad_origin","forbidden_account","invalid_session"]);
function maskEmail(e){const s=String(e||"");const at=s.indexOf("@");return at>0?s[0]+"***"+s.slice(at):""}
function maskIp(ip){const s=String(ip||"");const parts=s.split(".");return parts.length===4?parts[0]+"."+parts[1]+"."+parts[2]+".*":s.slice(0,12)}
function recordSecurity(ctx,env,event,fields){
  const now=Date.now();
  const entry=Object.assign({sb_security:true,event,ts:new Date(now).toISOString()},fields||{});
  console.warn(JSON.stringify(entry));
  let rec=SEC_EVENTS.get(event);
  if(!rec){rec={count:0,last_at:0,recent:[],last_ip:""};SEC_EVENTS.set(event,rec)}
  rec.count++;rec.last_at=now;rec.last_ip=maskIp(entry.ip||"");
  rec.recent.push(now);rec.recent=rec.recent.filter(ts=>now-ts<3600000).slice(-50);
  if(env&&env.SECURITY_KV){
    const write=(async()=>{
      try{
        const raw=await env.SECURITY_KV.get("security_alerts_v1");
        const data=raw?JSON.parse(raw):{};
        const cur=data[event]||{count:0,last_at:0,recent:[],last_ip:""};
        cur.count++;cur.last_at=now;cur.last_ip=rec.last_ip;
        cur.recent=(cur.recent||[]).concat(now).filter(ts=>now-ts<3600000).slice(-50);
        data[event]=cur;
        await env.SECURITY_KV.put("security_alerts_v1",JSON.stringify(data),{expirationTtl:604800});
      }catch(e){console.error(JSON.stringify({sb_security:true,event:"security_kv_write_failed",error:String(e&&e.message||e).slice(0,200)}))}
    })();
    if(ctx&&ctx.waitUntil)ctx.waitUntil(write);
  }
}
async function securityStatus(ctx,env){
  const now=Date.now();const merged={};
  for(const[event,rec]of SEC_EVENTS)merged[event]={count:rec.count,last_at:rec.last_at,recent:rec.recent.slice(),last_ip:rec.last_ip};
  let durable=false;
  if(env&&env.SECURITY_KV){
    durable=true;
    try{
      const raw=await env.SECURITY_KV.get("security_alerts_v1");
      if(raw){const data=JSON.parse(raw);for(const[event,rec]of Object.entries(data)){
        const cur=merged[event];
        if(!cur||rec.last_at>cur.last_at)merged[event]=rec;
        else{cur.count=Math.max(cur.count,rec.count||0);cur.recent=[...new Set(cur.recent.concat(rec.recent||[]))].sort()}
      }}
    }catch(e){/* status continua com os contadores em memoria */}
  }
  const events=Object.entries(merged).map(([event,rec])=>({
    event,count:rec.count||0,
    last_at:rec.last_at?new Date(rec.last_at).toISOString():null,
    last_hour:(rec.recent||[]).filter(ts=>now-ts<3600000).length,
    last_ip:rec.last_ip||"",
  })).sort((a,b)=>String(b.last_at).localeCompare(String(a.last_at)));
  const alert=events.some(e=>e.last_hour>0&&(SEC_ALERT_TYPES.has(e.event)||e.last_hour>=3));
  return{ok:true,alert,durable,generated_at:new Date(now).toISOString(),events,whatsapp_token_present:!!(env&&env.WHATSAPP_TOKEN),meta_app_secret_present:!!(env&&env.META_APP_SECRET),whatsapp_phone_number_id:WHATSAPP_PHONE_NUMBER_ID};
}
function timingSafeEqualStr(a,b){
  const x=String(a||""),y=String(b||"");
  if(x.length!==y.length)return false;
  let d=0;for(let i=0;i<x.length;i++)d|=x.charCodeAt(i)^y.charCodeAt(i);
  return d===0;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const ip=request.headers.get("cf-connecting-ip")||"unknown";
    if(rateLimited("ip:"+ip,120,60000)){recordSecurity(ctx,env,"rate_limit_ip",{ip,path:url.pathname,method:request.method});return sec(new Response("Too Many Requests",{status:429,headers:{"Retry-After":"60"}}))}

    if (url.pathname === "/send") {
      return sec(await handleSend(request, env, ctx));
    }
    if (url.pathname === "/send-media") {
      return sec(await handleSendMedia(request, env, ctx));
    }
    if (url.pathname === "/transcribe") {
      return sec(await handleTranscribe(request, env, ctx));
    }
    if (url.pathname === "/enrollment") {
      return sec(await handleEnrollment(request, env, ctx));
    }
    if (url.pathname === "/security-status") {
      return sec(await handleSecurityStatus(request, env, ctx));
    }

    if (request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge");
      if (mode === "subscribe" && token && env.VERIFY_TOKEN && timingSafeEqualStr(token, env.VERIFY_TOKEN) && challenge) {
        return sec(new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } }));
      }
      if (mode || token) recordSecurity(ctx,env,"webhook_bad_verify",{ip,path:url.pathname,method:request.method});
      return sec(new Response("Forbidden", { status: 403 }));
    }

    if (request.method !== "POST") {
      return sec(new Response("Method Not Allowed", { status: 405 }));
    }

    let payload;
    try {
      const raw=await request.text();
      if(raw.length>262144){recordSecurity(ctx,env,"webhook_payload_too_large",{ip,path:url.pathname,method:request.method,size:raw.length});return sec(new Response("Payload Too Large",{status:413}))}
      if(!env.META_APP_SECRET){recordSecurity(ctx,env,"webhook_secret_missing",{ip,path:url.pathname,method:request.method});return sec(new Response("Webhook sem assinatura configurada",{status:503}))}
      if(!(await validMetaSignature(request,env,raw))){recordSecurity(ctx,env,"webhook_bad_signature",{ip,path:url.pathname,method:request.method});return sec(new Response("Forbidden",{status:403}))}
      payload=JSON.parse(raw);
    } catch {
      recordSecurity(ctx,env,"webhook_bad_json",{ip,path:url.pathname,method:request.method});
      return sec(new Response("Bad Request", { status: 400 }));
    }

    const rows = [];
    const deliveryStatuses = [];
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        const value = change.value || {};
        const contacts = {};
        for (const c of value.contacts || []) {
          if (c.wa_id) contacts[c.wa_id] = (c.profile && c.profile.name) || "";
        }
        for (const msg of value.messages || []) {
          rows.push({
            name: contacts[msg.from] || "WhatsApp",
            contact: msg.from || "",
            message: extractText(msg),
            whatsapp_message_id: msg.id || null,
            quoted_whatsapp_message_id: (msg.context && msg.context.id) || null,
            media: extractMedia(msg),
          });
        }
        for (const st of value.statuses || []) {
          if (!st.id || !["sent","delivered","read","failed"].includes(st.status)) continue;
          const err = Array.isArray(st.errors) && st.errors.length ? st.errors[0] : null;
          deliveryStatuses.push({
            whatsapp_message_id: String(st.id).slice(0, 200),
            status: st.status,
            status_at: st.timestamp && /^\d+$/.test(String(st.timestamp))
              ? new Date(Number(st.timestamp) * 1000).toISOString() : new Date().toISOString(),
            recipient_id: st.recipient_id ? String(st.recipient_id).replace(/\D/g, "").slice(0, 20) : null,
            error_code: err && Number.isFinite(Number(err.code)) ? Number(err.code) : null,
            error_title: err ? String(err.title || err.message || "").slice(0, 300) || null : null,
          });
        }
      }
    }

    for (const st of deliveryStatuses) {
      console.log(JSON.stringify({sb_whatsapp_delivery:true,...st}));
      try {
        const linked = await rpcWorker(env, "update_whatsapp_delivery_status_v2", {
          p_whatsapp_message_id: st.whatsapp_message_id,
          p_status: st.status,
          p_status_at: st.status_at,
          p_recipient_id: st.recipient_id,
          p_error_code: st.error_code,
          p_error_title: st.error_title,
        });
        console.log(JSON.stringify({sb_whatsapp_delivery_linked:true,wamid:st.whatsapp_message_id,status:st.status,linked:!!linked}));
      } catch (err) {
        console.error("delivery status failed", st.status, String(err && err.message || err));
      }
    }

    for (const row of rows) {
      // RPC security definer: insere ignorando duplicata pelo id da mensagem
      // (insert direto com on_conflict esbarra na RLS de leitura).
      const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/insert_whatsapp_ticket_v2", {
        method: "POST",
        headers: {
          apikey: env.SUPABASE_PUBLISHABLE_KEY,
          Authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          p_secret: env.WORKER_RPC_SECRET || "", p_name: row.name,
          p_contact: row.contact,
          p_message: row.message,
          p_whatsapp_message_id: row.whatsapp_message_id,
          p_quoted_whatsapp_message_id: row.quoted_whatsapp_message_id || null,
        }),
      });
      if (!res.ok) {
        // 200 mesmo assim para a Meta não ficar reenviando em loop;
        // o erro fica no log do Worker.
        console.error("supabase insert failed", res.status, await res.text());
      } else {
        if (row.media) {
          try { await handleInboundMedia(row, env); }
          catch (err) { console.error("media failed", String(err && err.message || err)); }
        }
        try { await handleBot(row, env); }
        catch (err) { console.error("bot failed", String(err && err.message || err)); }
      }
    }

    return sec(new Response("EVENT_RECEIVED", { status: 200 }));
  },
};

function parseRatingAnswer(text) {
  const norm = String(text || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ").trim().replace(/^nota /, "");
  const words = { pessimo: 1, ruim: 2, regular: 3, bom: 4, otimo: 5 };
  const m = norm.match(/^([1-5])(?: (pessimo|ruim|regular|bom|otimo))?$/)
    || norm.match(/^(pessimo|ruim|regular|bom|otimo)(?: ([1-5]))?$/);
  if (!m) return null;
  const num = /^[1-5]$/.test(m[1]) ? parseInt(m[1], 10) : (m[2] ? parseInt(m[2], 10) : null);
  const word = words[m[1]] || words[m[2]] || null;
  if (num && word && num !== word) return null;
  return num || word;
}

function corsHeaders(request, allowedOrigins, methods, allowHeaders) {
  const origin = request.headers.get("Origin") || "";
  const headers = {
    "Access-Control-Allow-Methods": methods || "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": allowHeaders || "Authorization, Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
  if ((allowedOrigins || ALLOWED_ORIGINS).has(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonResponse(request, status, body, allowedOrigins) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(request, allowedOrigins) },
  });
}

function enrollmentJson(request, status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      ...corsHeaders(request, ENROLLMENT_ORIGINS, "POST, OPTIONS", "Content-Type"),
    },
  });
}

function isSupportEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  return SUPPORT_EMAILS.has(e) ||
    /^[a-z0-9][a-z0-9._-]*\.suporte@sbidiomas\.edu\.br$/.test(e);
}


async function handleSecurityStatus(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== "GET") return jsonResponse(request, 405, { ok: false, error: "Método não permitido. Use GET." });
  const origin=request.headers.get("Origin")||"";
  const ip=request.headers.get("cf-connecting-ip")||"unknown";
  if(origin && !ALLOWED_ORIGINS.has(origin)){recordSecurity(ctx,env,"bad_origin",{ip,path:"/security-status",method:request.method,origin:String(origin).slice(0,120)});return jsonResponse(request,403,{ok:false,error:"Origem não permitida."})}
  const auth=request.headers.get("Authorization")||"";
  const sessionToken=auth.startsWith("Bearer ")?auth.slice(7).trim():"";
  if(!sessionToken)return jsonResponse(request,401,{ok:false,error:"Faça login no SB Suporte."});
  let user;
  try{
    const meRes=await fetch(env.SUPABASE_URL+"/auth/v1/user",{headers:{apikey:env.SUPABASE_PUBLISHABLE_KEY,Authorization:"Bearer "+sessionToken}});
    if(!meRes.ok){recordSecurity(ctx,env,"invalid_session",{ip,path:"/security-status",method:request.method,status:meRes.status});return jsonResponse(request,401,{ok:false,error:"Sessão expirada."})}
    user=await meRes.json();
  }catch(err){
    console.error(JSON.stringify({sb_security:true,event:"security_status_auth_failed",error:String(err&&err.message||err).slice(0,200)}));
    return jsonResponse(request,502,{ok:false,error:"Não consegui confirmar seu login agora."});
  }
  if(!isSupportEmail(user&&user.email)){
    recordSecurity(ctx,env,"forbidden_account",{ip,path:"/security-status",method:request.method,email:maskEmail(user&&user.email)});
    return jsonResponse(request,403,{ok:false,error:"Esta conta não tem permissão para ver os alertas."});
  }
  return jsonResponse(request,200,await securityStatus(ctx,env));
}

/* ---------- Matrícula pública com Turnstile ----------
   Payload JSON esperado (formulário do site da escola):
   { name, language: "Inglês"|"Espanhol", level, whatsapp, best_time,
     state, city, turnstile_token }
   (bestTime e cf-turnstile-response/captcha_token também são aceitos.)
   O pedido só é gravado depois que o siteverify aprova o token para um
   dos domínios da escola; a gravação é pela RPC insert_enrollment_v2,
   que exige o WORKER_RPC_SECRET (o navegador nunca fala direto com a
   tabela por este caminho). */
function enrollmentField(value) {
  if (typeof value !== "string") return null;
  return value.trim().replace(/\s+/g, " ");
}

async function handleEnrollment(request, env, ctx) {
  const origin = request.headers.get("Origin") || "";
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (request.method === "OPTIONS") {
    if (!ENROLLMENT_ORIGINS.has(origin)) {
      recordSecurity(ctx, env, "bad_origin", { ip, path: "/enrollment", method: request.method, origin: String(origin).slice(0, 120) });
      return enrollmentJson(request, 403, { ok: false, error: "Origem não permitida." });
    }
    return new Response(null, {
      status: 204,
      headers: corsHeaders(request, ENROLLMENT_ORIGINS, "POST, OPTIONS", "Content-Type"),
    });
  }
  if (request.method !== "POST") {
    return enrollmentJson(request, 405, { ok: false, error: "Método não permitido. Use POST." });
  }
  if (!ENROLLMENT_ORIGINS.has(origin)) {
    recordSecurity(ctx, env, "bad_origin", { ip, path: "/enrollment", method: request.method, origin: String(origin).slice(0, 120) });
    return enrollmentJson(request, 403, { ok: false, error: "Origem não permitida." });
  }
  if (rateLimited("enrollment:" + ip, 10, 600000)) {
    recordSecurity(ctx, env, "rate_limit_enrollment", { ip, path: "/enrollment", method: request.method });
    return enrollmentJson(request, 429, { ok: false, error: "Muitas tentativas seguidas. Aguarde alguns minutos e tente de novo." });
  }
  // Fail-closed: sem segredo do Turnstile (ou sem a configuração da RPC)
  // nenhum pedido é aceito — e o token do visitante não é consumido.
  if (!env.TURNSTILE_SECRET || !env.WORKER_RPC_SECRET || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
    console.error(JSON.stringify({ sb_security: true, event: "enrollment_not_configured", turnstile: !!env.TURNSTILE_SECRET }));
    return enrollmentJson(request, 503, { ok: false, error: "A matrícula online está temporariamente indisponível. Tente de novo em instantes ou fale com a escola pelo WhatsApp." });
  }
  const contentType = String(request.headers.get("content-type") || "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    return enrollmentJson(request, 415, { ok: false, error: "Pedido inválido." });
  }

  let body;
  try {
    body = await readJsonLimited(request, 8192);
  } catch (err) {
    if (err && err.message === "too_large") {
      return enrollmentJson(request, 413, { ok: false, error: "Pedido muito grande." });
    }
    return enrollmentJson(request, 400, { ok: false, error: "Pedido inválido." });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return enrollmentJson(request, 400, { ok: false, error: "Pedido inválido." });
  }

  const name = enrollmentField(body.name);
  const language = enrollmentField(body.language);
  const level = enrollmentField(body.level);
  const bestTime = enrollmentField(body.best_time != null ? body.best_time : body.bestTime);
  const state = enrollmentField(body.state);
  const city = enrollmentField(body.city);
  const whatsappRaw = typeof body.whatsapp === "string" ? body.whatsapp : "";
  const whatsapp = whatsappRaw.replace(/\D/g, "");
  const turnstileToken = typeof body.turnstile_token === "string" ? body.turnstile_token.trim()
    : typeof body["cf-turnstile-response"] === "string" ? body["cf-turnstile-response"].trim()
    : typeof body.captcha_token === "string" ? body.captcha_token.trim()
    : typeof body.captchaToken === "string" ? body.captchaToken.trim() : "";

  if (!name || name.length < 2 || name.length > 120 || name.split(" ").length < 2) {
    return enrollmentJson(request, 400, { ok: false, error: "Digite seu nome completo (nome e sobrenome)." });
  }
  if (language !== "Inglês" && language !== "Espanhol") {
    return enrollmentJson(request, 400, { ok: false, error: "Escolha o idioma: Inglês ou Espanhol." });
  }
  if (!level || level.length > 80) {
    return enrollmentJson(request, 400, { ok: false, error: "Escolha o nível que você acha que tem hoje." });
  }
  if (whatsapp.length < 10 || whatsapp.length > 15) {
    return enrollmentJson(request, 400, { ok: false, error: "Confira o número de WhatsApp (com DDD)." });
  }
  if (!bestTime || bestTime.length > 120) {
    return enrollmentJson(request, 400, { ok: false, error: "Escolha o melhor horário para as suas aulas." });
  }
  if (!state || !/^[A-Za-z]{2}$/.test(state)) {
    return enrollmentJson(request, 400, { ok: false, error: "Escolha o estado onde você mora." });
  }
  if (!city || city.length < 2 || city.length > 120) {
    return enrollmentJson(request, 400, { ok: false, error: "Escolha a cidade onde você mora." });
  }
  if (!turnstileToken || turnstileToken.length > 4096) {
    return enrollmentJson(request, 400, { ok: false, error: "Complete a verificação de segurança e tente de novo." });
  }

  // Confere o token no Turnstile (siteverify). Token é de uso único e
  // expira rápido; qualquer falha aqui barra o pedido (fail-closed).
  let verify;
  try {
    const form = new URLSearchParams();
    form.set("secret", env.TURNSTILE_SECRET);
    form.set("response", turnstileToken);
    if (ip !== "unknown") form.set("remoteip", ip);
    const verifyRes = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    });
    if (!verifyRes.ok) throw new Error("siteverify " + verifyRes.status);
    verify = await verifyRes.json();
  } catch (err) {
    console.error(JSON.stringify({ sb_security: true, event: "enrollment_siteverify_failed", error: String(err && err.message || err).slice(0, 200) }));
    return enrollmentJson(request, 502, { ok: false, error: "Não consegui confirmar a verificação de segurança agora. Tente de novo em instantes." });
  }
  const hostnameOk = !!verify && ENROLLMENT_HOSTNAMES.has(String(verify.hostname || "").toLowerCase());
  const actionOk = !verify || verify.action == null || verify.action === "" || verify.action === "enrollment" || verify.action === "matricula";
  if (!verify || verify.success !== true || !hostnameOk || !actionOk) {
    recordSecurity(ctx, env, "enrollment_captcha_failed", {
      ip, path: "/enrollment", method: request.method,
      hostname: String((verify && verify.hostname) || "").slice(0, 120),
      action: String((verify && verify.action) || "").slice(0, 60),
      codes: Array.isArray(verify && verify["error-codes"]) ? verify["error-codes"].slice(0, 5) : [],
    });
    return enrollmentJson(request, 400, { ok: false, error: "Verificação de segurança não aprovada. Recarregue a página e tente de novo." });
  }

  // Grava pela RPC protegida pelo segredo do Worker. Constraints e o
  // trigger de rate-limit da tabela continuam valendo no banco.
  let rpcRes;
  try {
    rpcRes = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/insert_enrollment_v2", {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        p_secret: env.WORKER_RPC_SECRET,
        p_name: name,
        p_language: language,
        p_level: level,
        p_whatsapp: whatsapp,
        p_best_time: bestTime,
        p_state: state.toUpperCase(),
        p_city: city,
      }),
    });
  } catch (err) {
    console.error(JSON.stringify({ sb_security: true, event: "enrollment_rpc_failed", error: String(err && err.message || err).slice(0, 200) }));
    return enrollmentJson(request, 502, { ok: false, error: "Não consegui enviar seu pedido agora. Tente de novo em instantes." });
  }
  if (!rpcRes.ok) {
    const detail = await rpcRes.text().catch(() => "");
    console.error(JSON.stringify({ sb_security: true, event: "enrollment_rpc_rejected", status: rpcRes.status }));
    if (detail.includes("rate_limited")) {
      return enrollmentJson(request, 429, { ok: false, error: "Já recebemos um pedido com esse WhatsApp há pouco. A escola vai te chamar por lá; se precisar, tente de novo mais tarde." });
    }
    return enrollmentJson(request, 502, { ok: false, error: "Não consegui enviar seu pedido agora. Tente de novo em instantes." });
  }

  return enrollmentJson(request, 201, {
    ok: true,
    message: "Pedido de matrícula recebido! A escola vai te chamar no WhatsApp para combinar a aula experimental gratuita.",
  });
}

async function handleSend(request, env, ctx) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }
  if (request.method !== "POST") {
    return jsonResponse(request, 405, { ok: false, error: "Método não permitido. Use POST." });
  }
  const origin=request.headers.get("Origin")||"";
  const ip=request.headers.get("cf-connecting-ip")||"unknown";
  if(origin && !ALLOWED_ORIGINS.has(origin)){recordSecurity(ctx,env,"bad_origin",{ip,path:"/send",method:request.method,origin:String(origin).slice(0,120)});return jsonResponse(request,403,{ok:false,error:"Origem não permitida."})}

  const auth = request.headers.get("Authorization") || "";
  const sessionToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!sessionToken) {
    recordSecurity(ctx,env,"missing_session_token",{ip,path:"/send",method:request.method});
    return jsonResponse(request, 401, { ok: false, error: "Faça login no SB Suporte para responder." });
  }

  // Valida a sessão no Supabase Auth e confere se é conta de suporte.
  let user;
  try {
    const meRes = await fetch(env.SUPABASE_URL + "/auth/v1/user", {
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: "Bearer " + sessionToken,
      },
    });
    if (!meRes.ok) {
      recordSecurity(ctx,env,"invalid_session",{ip,path:"/send",method:request.method,status:meRes.status});
      return jsonResponse(request, 401, { ok: false, error: "Sessão expirada. Saia e entre de novo no SB Suporte." });
    }
    user = await meRes.json();
  } catch (err) {
    console.error("supabase auth check failed", String(err && err.message || err));
    return jsonResponse(request, 502, { ok: false, error: "Não consegui confirmar seu login agora. Tente de novo." });
  }
  if (!isSupportEmail(user && user.email)) {
    recordSecurity(ctx,env,"forbidden_account",{ip,path:"/send",method:request.method,email:maskEmail(user&&user.email)});
    return jsonResponse(request, 403, { ok: false, error: "Esta conta não tem permissão para atender pelo SB Suporte." });
  }

  if(rateLimited("send:"+String(user.id||user.email||""),30,60000)){recordSecurity(ctx,env,"rate_limit_send",{ip,path:"/send",method:request.method,email:maskEmail(user.email)});return jsonResponse(request,429,{ok:false,error:"Muitas mensagens seguidas. Aguarde um minuto."})}
  let body;
  try {
    body = await readJsonLimited(request,16384);
  } catch {
    return jsonResponse(request, 400, { ok: false, error: "Pedido inválido." });
  }
  const to = String(body.to || "").replace(/\D/g, "");
  const text = String(body.text || "").trim();
  const contactName = String(body.name || "WhatsApp").trim().slice(0, 120) || "WhatsApp";
  const quotedText = String(body.quote_text || "").trim().slice(0, 1000) || null;
  const quotedId = String(body.quote_whatsapp_message_id || "").trim().slice(0, 200) || null;
  // "resolvido" = mensagem de finalização com avaliação: grava sem reabrir a conversa.
  const outStatus = body.status === "resolvido" ? "resolvido" : "em_atendimento";
  if (to.length < 10 || to.length > 15) {
    return jsonResponse(request, 400, { ok: false, error: "Número de WhatsApp inválido para responder." });
  }
  if (!text) {
    return jsonResponse(request, 400, { ok: false, error: "Escreva a mensagem antes de enviar." });
  }
  if (text.length > 4096) {
    return jsonResponse(request, 400, { ok: false, error: "Mensagem muito longa para o WhatsApp (máximo 4096 caracteres)." });
  }

  const meta = (user && user.user_metadata) || {};
  const assignee = String(meta.display_name || meta.full_name || meta.name ||
    String(user.email || "").split("@")[0] || "Suporte").slice(0, 120);

  async function saveOutgoing(message, waId) {
    const saveRes = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/insert_whatsapp_outgoing", {
      method: "POST",
      headers: {
        apikey: env.SUPABASE_PUBLISHABLE_KEY,
        Authorization: "Bearer " + sessionToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        p_name: contactName,
        p_contact: to,
        p_message: message,
        p_whatsapp_message_id: waId,
        p_assignee: assignee,
        p_status: outStatus,
        p_quoted_text: quotedText,
        p_quoted_whatsapp_message_id: quotedId,
      }),
    });
    if (!saveRes.ok) {
      console.error("supabase outgoing insert failed", saveRes.status, await saveRes.text());
      return false;
    }
    return true;
  }

  if (!env.WHATSAPP_TOKEN) {
    // Resposta citando o cliente fica registrada na conversa mesmo sem token
    // (marcada como não enviada, igual às mensagens do Robô SB).
    if (quotedText || quotedId) {
      const recorded = text + "\n[Não enviada — token do WhatsApp pendente]";
      let savedQuote = false;
      try { savedQuote = await saveOutgoing(recorded, null); }
      catch (err) { console.error("supabase outgoing insert failed", String(err && err.message || err)); }
      if (savedQuote) {
        return jsonResponse(request, 200, {
          ok: true, id: null,
          warning: "Resposta registrada na conversa com a citação. Ainda não foi enviada: token do WhatsApp pendente.",
        });
      }
    }
    return jsonResponse(request, 503, {
      ok: false,
      error: "Token do WhatsApp ainda não configurado no SB Suporte (secret WHATSAPP_TOKEN). A conversa já aparece aqui; falta só esse passo para responder por dentro.",
    });
  }

  // Envia pela Cloud API oficial da Meta.
  let graphRes, graphBody;
  try {
    graphRes = await fetch(
      "https://graph.facebook.com/v27.0/" + WHATSAPP_PHONE_NUMBER_ID + "/messages",
      {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env.WHATSAPP_TOKEN,
          "content-type": "application/json",
        },
        body: JSON.stringify(Object.assign({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizeWhatsAppTo(to),
          type: "text",
          // Com id da mensagem citada: reply nativo. Sem id: citação simples no texto.
          text: { body: (!quotedId && quotedText)
            ? "> " + quotedText.replace(/\s+/g, " ").slice(0, 300) + "\n\n" + text
            : text, preview_url: false },
        }, quotedId ? { context: { message_id: quotedId } } : {})),
      }
    );
    graphBody = await graphRes.json().catch(() => null);
  } catch (err) {
    console.error("graph send failed", String(err && err.message || err));
    return jsonResponse(request, 502, { ok: false, error: "Não consegui falar com o WhatsApp agora. Tente de novo em instantes." });
  }
  if (!graphRes.ok) {
    const metaMsg = graphBody && graphBody.error && graphBody.error.message;
    console.error("graph send rejected", graphRes.status, metaMsg || "");
    return jsonResponse(request, 502, {
      ok: false,
      error: "O WhatsApp recusou o envio" + (metaMsg ? ": " + metaMsg : ". Confira o número e tente de novo."),
    });
  }

  const waId = graphBody && graphBody.messages && graphBody.messages[0] && graphBody.messages[0].id || null;

  // Grava a saída no histórico (direction=out, em_atendimento: não vira chamado novo).
  let saved = true;
  try { saved = await saveOutgoing(text, waId); }
  catch (err) {
    saved = false;
    console.error("supabase outgoing insert failed", String(err && err.message || err));
  }

  return jsonResponse(request, 200, {
    ok: true,
    id: waId,
    warning: saved ? null : "Mensagem enviada, mas não consegui gravar no histórico agora.",
  });
}

/* ---------- Mídia WhatsApp (receber/exibir/tocar + enviar anexo) ----------
   Cliente: image/audio/video/document/sticker. Com WHATSAPP_TOKEN, baixa da
   Meta (GET /{media-id} -> url -> download com Bearer), guarda base64 em
   support_media (RLS só suporte) via RPC com segredo do Worker e, se áudio,
   transcreve com Workers AI Whisper (binding AI) quando disponível.
   Sem token: grava só o marcador/metadados — a central mostra "pendente".
   Atendente: POST /send-media {to,name,caption,media_id} envia
   imagem/vídeo/documento (NÃO áudio). Sem token, registra na conversa
   marcada como não enviada. */
function extractMedia(msg) {
  const types = ["image","audio","video","document","sticker"];
  if (!types.includes(msg.type)) return null;
  const m = msg[msg.type] || {};
  if (!m.id) return null;
  return {
    type: msg.type,
    meta_media_id: String(m.id),
    mime_type: m.mime_type || null,
    filename: m.filename || null,
    caption: m.caption || "",
    voice: !!m.voice,
  };
}
function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 32768;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}
function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
async function rpcWorker(env, fn, body) {
  const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({ p_secret: env.WORKER_RPC_SECRET || "", ...body }),
  });
  if (!res.ok) throw new Error(fn + " " + res.status + " " + (await res.text()).slice(0, 200));
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
async function transcribeAudio(env, base64) {
  if (!env.AI || typeof env.AI.run !== "function") return null;
  const out = await env.AI.run("@cf/openai/whisper-large-v3-turbo", {
    audio: base64, task: "transcribe", language: "pt", vad_filter: true,
  });
  const text = out && typeof out.text === "string" ? out.text.trim() : "";
  return text || null;
}
async function handleInboundMedia(row, env) {
  const media = row.media;
  let dataBase64 = null, size = null, mime = media.mime_type, transcript = null;
  let transcriptStatus = media.type === "audio" ? "pendente" : "nao_aplica";
  if (env.WHATSAPP_TOKEN) {
    const metaRes = await fetch("https://graph.facebook.com/v27.0/" + encodeURIComponent(media.meta_media_id), {
      headers: { Authorization: "Bearer " + env.WHATSAPP_TOKEN },
    });
    const meta = await metaRes.json().catch(() => null);
    if (!metaRes.ok || !meta || !meta.url) throw new Error("meta media " + metaRes.status);
    mime = meta.mime_type || mime;
    const dl = await fetch(meta.url, { headers: { Authorization: "Bearer " + env.WHATSAPP_TOKEN } });
    if (!dl.ok) throw new Error("media download " + dl.status);
    const buf = new Uint8Array(await dl.arrayBuffer());
    if (buf.length > 16777216) throw new Error("media too large");
    size = buf.length;
    dataBase64 = bytesToBase64(buf);
    if (media.type === "audio") {
      try {
        transcript = await transcribeAudio(env, dataBase64);
        transcriptStatus = transcript ? "pronta" : "indisponivel";
      } catch (err) {
        console.error("transcribe failed", String(err && err.message || err));
        transcriptStatus = "indisponivel";
      }
    }
  }
  await rpcWorker(env, "attach_whatsapp_media_v2", {
    p_whatsapp_message_id: row.whatsapp_message_id,
    p_meta_media_id: media.meta_media_id,
    p_media_type: media.type,
    p_mime_type: mime,
    p_filename: media.filename,
    p_size_bytes: size,
    p_data_base64: dataBase64,
    p_transcript: transcript,
    p_transcript_status: transcriptStatus,
  });
}


/* POST /transcribe: áudio das Dúvidas da escola (aluno/professor logado)
   -> transcrição fiel via Workers AI. Sem guardar o áudio aqui. */
async function handleTranscribe(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request, ENROLLMENT_ORIGINS) });
  if (request.method !== "POST") return jsonResponse(request, 405, { ok: false, error: "Método não permitido." }, ENROLLMENT_ORIGINS);
  const origin = request.headers.get("Origin") || "";
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (!ENROLLMENT_ORIGINS.has(origin)) { recordSecurity(ctx, env, "bad_origin", { ip, path: "/transcribe", method: request.method }); return jsonResponse(request, 403, { ok: false, error: "Origem não permitida." }, ENROLLMENT_ORIGINS); }
  const auth = request.headers.get("Authorization") || "";
  const sessionToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!sessionToken) return jsonResponse(request, 401, { ok: false, error: "Faça login para transcrever." }, ENROLLMENT_ORIGINS);
  let user;
  try {
    const meRes = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + sessionToken } });
    if (!meRes.ok) return jsonResponse(request, 401, { ok: false, error: "Sessão expirada." }, ENROLLMENT_ORIGINS);
    user = await meRes.json();
  } catch { return jsonResponse(request, 502, { ok: false, error: "Não consegui confirmar seu login." }, ENROLLMENT_ORIGINS); }
  if (rateLimited("transcribe:" + String(user.id || ""), 10, 60000)) return jsonResponse(request, 429, { ok: false, error: "Muitas transcrições seguidas. Aguarde um minuto." }, ENROLLMENT_ORIGINS);
  let body;
  try { body = await readJsonLimited(request, 14000000); } catch { return jsonResponse(request, 413, { ok: false, error: "Áudio grande demais para transcrever (máx. 10 MB)." }, ENROLLMENT_ORIGINS); }
  const b64 = String(body.audio_base64 || "");
  if (!b64 || b64.length > 14000000 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return jsonResponse(request, 400, { ok: false, error: "Áudio inválido." }, ENROLLMENT_ORIGINS);
  try {
    const transcript = await transcribeAudio(env, b64);
    if (!transcript) return jsonResponse(request, 502, { ok: false, error: "Transcrição indisponível agora." }, ENROLLMENT_ORIGINS);
    return jsonResponse(request, 200, { ok: true, transcript: transcript.slice(0, 8000) }, ENROLLMENT_ORIGINS);
  } catch (err) {
    console.error("transcribe endpoint failed", String(err && err.message || err));
    return jsonResponse(request, 502, { ok: false, error: "Transcrição indisponível agora." }, ENROLLMENT_ORIGINS);
  }
}

async function handleSendMedia(request, env, ctx) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(request) });
  if (request.method !== "POST") return jsonResponse(request, 405, { ok: false, error: "Método não permitido. Use POST." });
  const origin = request.headers.get("Origin") || "";
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (origin && !ALLOWED_ORIGINS.has(origin)) { recordSecurity(ctx, env, "bad_origin", { ip, path: "/send-media", method: request.method }); return jsonResponse(request, 403, { ok: false, error: "Origem não permitida." }); }
  const auth = request.headers.get("Authorization") || "";
  const sessionToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!sessionToken) return jsonResponse(request, 401, { ok: false, error: "Faça login no SB Suporte para responder." });
  let user;
  try {
    const meRes = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + sessionToken } });
    if (!meRes.ok) return jsonResponse(request, 401, { ok: false, error: "Sessão expirada. Saia e entre de novo no SB Suporte." });
    user = await meRes.json();
  } catch { return jsonResponse(request, 502, { ok: false, error: "Não consegui confirmar seu login agora. Tente de novo." }); }
  if (!isSupportEmail(user && user.email)) return jsonResponse(request, 403, { ok: false, error: "Esta conta não tem permissão para atender pelo SB Suporte." });
  if (rateLimited("send-media:" + String(user.id || user.email || ""), 20, 60000)) return jsonResponse(request, 429, { ok: false, error: "Muitos anexos seguidos. Aguarde um minuto." });
  let body;
  try { body = await readJsonLimited(request, 16384); } catch { return jsonResponse(request, 400, { ok: false, error: "Pedido inválido." }); }
  const to = String(body.to || "").replace(/\D/g, "");
  const contactName = String(body.name || "WhatsApp").trim().slice(0, 120) || "WhatsApp";
  const captionText = String(body.caption || "").trim().slice(0, 1024);
  const mediaId = String(body.media_id || "").trim();
  if (to.length < 10 || to.length > 15) return jsonResponse(request, 400, { ok: false, error: "Número de WhatsApp inválido." });
  if (!/^[0-9a-f-]{36}$/i.test(mediaId)) return jsonResponse(request, 400, { ok: false, error: "Anexo inválido." });
  let media;
  try { media = await rpcWorker(env, "get_support_media_v2", { p_media_id: mediaId }); }
  catch (err) { console.error("get media failed", String(err && err.message || err)); return jsonResponse(request, 502, { ok: false, error: "Não consegui ler o anexo agora." }); }
  if (!media || !media.data_base64) return jsonResponse(request, 400, { ok: false, error: "Anexo não encontrado." });
  if (!["image","video","document"].includes(media.media_type)) {
    return jsonResponse(request, 400, { ok: false, error: "Só dá para enviar imagem, vídeo ou documento. Áudio não é enviado pela central." });
  }
  const meta = (user && user.user_metadata) || {};
  const assignee = String(meta.display_name || meta.full_name || meta.name || String(user.email || "").split("@")[0] || "Suporte").slice(0, 120);
  const label = media.media_type === "image" ? "[imagem]" : media.media_type === "video" ? "[vídeo]" : "[documento" + (media.filename ? ": " + media.filename : "") + "]";
  async function saveOutgoing(message, waId) {
    const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/insert_whatsapp_outgoing", {
      method: "POST",
      headers: { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + sessionToken, "content-type": "application/json" },
      body: JSON.stringify({ p_name: contactName, p_contact: to, p_message: message, p_whatsapp_message_id: waId, p_assignee: assignee, p_status: "em_atendimento", p_quoted_text: null, p_quoted_whatsapp_message_id: null }),
    });
    if (!res.ok) { console.error("outgoing media insert failed", res.status, await res.text()); return false; }
    try { await rpcWorker(env, "attach_media_to_ticket_v2", { p_whatsapp_message_id: waId, p_media_id: mediaId }); }
    catch (err) { console.error("attach outgoing media failed", String(err && err.message || err)); }
    return true;
  }
  if (!env.WHATSAPP_TOKEN) {
    const waId = "local-" + mediaId;
    const saved = await saveOutgoing(label + (captionText ? " " + captionText : "") + "\n[Não enviada — token do WhatsApp pendente]", waId);
    if (!saved) return jsonResponse(request, 502, { ok: false, error: "Não consegui registrar o anexo na conversa." });
    return jsonResponse(request, 200, { ok: true, id: null, warning: "Anexo registrado na conversa. Ainda não foi enviado: token do WhatsApp pendente." });
  }
  // Sobe a mídia para a Meta e envia pelo id.
  let graphMediaId;
  try {
    const bytes = base64ToBytes(media.data_base64);
    const form = new FormData();
    form.append("messaging_product", "whatsapp");
    form.append("type", media.mime_type || "application/octet-stream");
    form.append("file", new Blob([bytes], { type: media.mime_type || "application/octet-stream" }), media.filename || ("anexo." + media.media_type));
    const up = await fetch("https://graph.facebook.com/v27.0/" + WHATSAPP_PHONE_NUMBER_ID + "/media", {
      method: "POST", headers: { Authorization: "Bearer " + env.WHATSAPP_TOKEN }, body: form,
    });
    const upBody = await up.json().catch(() => null);
    if (!up.ok || !upBody || !upBody.id) {
      const msg = upBody && upBody.error && upBody.error.message;
      return jsonResponse(request, 502, { ok: false, error: "O WhatsApp recusou o anexo" + (msg ? ": " + msg : ".") });
    }
    graphMediaId = upBody.id;
  } catch (err) {
    console.error("media upload failed", String(err && err.message || err));
    return jsonResponse(request, 502, { ok: false, error: "Não consegui enviar o anexo agora. Tente de novo." });
  }
  const mediaObj = { id: graphMediaId };
  if (captionText && media.media_type !== "document") mediaObj.caption = captionText;
  if (media.media_type === "document") { if (captionText) mediaObj.caption = captionText; if (media.filename) mediaObj.filename = media.filename; }
  let graphRes, graphBody;
  try {
    graphRes = await fetch("https://graph.facebook.com/v27.0/" + WHATSAPP_PHONE_NUMBER_ID + "/messages", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.WHATSAPP_TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: normalizeWhatsAppTo(to), type: media.media_type, [media.media_type]: mediaObj }),
    });
    graphBody = await graphRes.json().catch(() => null);
  } catch { return jsonResponse(request, 502, { ok: false, error: "Não consegui falar com o WhatsApp agora." }); }
  if (!graphRes.ok) {
    const msg = graphBody && graphBody.error && graphBody.error.message;
    return jsonResponse(request, 502, { ok: false, error: "O WhatsApp recusou o envio" + (msg ? ": " + msg : ".") });
  }
  const waId = graphBody && graphBody.messages && graphBody.messages[0] && graphBody.messages[0].id || ("local-" + mediaId);
  const saved = await saveOutgoing(label + (captionText ? " " + captionText : ""), waId);
  return jsonResponse(request, 200, { ok: true, id: waId, warning: saved ? null : "Anexo enviado, mas não consegui gravar no histórico agora." });
}

function extractText(msg) {
  switch (msg.type) {
    case "text":
      return (msg.text && msg.text.body) || "";
    case "image":
      return "[imagem]" + caption(msg.image);
    case "audio":
      return "[áudio]";
    case "video":
      return "[vídeo]" + caption(msg.video);
    case "document":
      return "[documento" + (msg.document && msg.document.filename ? ": " + msg.document.filename : "") + "]" + caption(msg.document);
    case "sticker":
      return "[figurinha]";
    case "location":
      return "[localização]";
    case "contacts":
      return "[contato compartilhado]";
    case "button":
      return (msg.button && msg.button.text) || "[botão]";
    case "interactive": {
      const i = msg.interactive || {};
      const reply = i.button_reply || i.list_reply || {};
      return reply.title || "[resposta interativa]";
    }
    case "reaction":
      return "[reação " + ((msg.reaction && msg.reaction.emoji) || "") + "]";
    default:
      return "[" + (msg.type || "mensagem") + "]";
  }
}

function caption(media) {
  return media && media.caption ? " " + media.caption : "";
}


/* ---------- Robô de menu (Robô SB) ---------- */
const BOT_MENU = (name) =>
  "Olá" + (name && name !== "WhatsApp" ? ", " + String(name).split(/\s+/)[0] : "") +
  "! 👋 Aqui é o Robô SB, da SB Idiomas. Como posso ajudar?\n\n" +
  "1️⃣ Quero me matricular\n" +
  "2️⃣ Dúvida sobre aulas e horários\n" +
  "3️⃣ Preço e pagamento\n" +
  "4️⃣ Já sou aluno / dúvida no sistema\n" +
  "5️⃣ Falar com atendente humano\n\n" +
  "Digite o número da opção.";

function botNorm(t) {
  return String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
}
function botChoice(t) {
  const m = botNorm(t).match(/^[1-9]\b/) || botNorm(t).match(/\b([1-9])\b/);
  return m ? Number(m[1] || m[0]) : null;
}
async function botRpc(env, fn, body) {
  const res = await fetch(env.SUPABASE_URL + "/rest/v1/rpc/" + fn, {
    method: "POST",
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      Authorization: "Bearer " + env.SUPABASE_PUBLISHABLE_KEY,
      "content-type": "application/json",
    },
    body: JSON.stringify({p_secret: env.WORKER_RPC_SECRET || "", ...body}),
  });
  if (!res.ok) throw new Error(fn + " " + res.status + " " + (await res.text()).slice(0, 200));
  const txt = await res.text();
  return txt ? JSON.parse(txt) : null;
}
async function botSendGraph(env, to, text) {
  const res = await fetch("https://graph.facebook.com/v27.0/" + WHATSAPP_PHONE_NUMBER_ID + "/messages", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.WHATSAPP_TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: normalizeWhatsAppTo(to), type: "text", text: { body: text, preview_url: false } }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error("graph " + res.status + " " + ((body && body.error && body.error.message) || ""));
  return body && body.messages && body.messages[0] && body.messages[0].id || null;
}

function botTransfer(summary, reply) {
  return { step: "human", topic: null, summary, paused: true, transfer: true, resolve: false,
    reply: reply || "Certo! Vou te passar para um atendente humano aqui da SB Idiomas. Já deixei o resumo da nossa conversa para ele. Aguarde um instante, por favor. 😊",
    summaryRow: "🤖 Resumo do Robô SB para o atendente: " + summary };
}

function botDecide(ctx, row) {
  const text = String(row.message || "").trim();
  const norm = botNorm(text);
  const choice = botChoice(text);
  const prev = ctx.summary || "";
  const add = (part) => prev ? prev + " > " + part : part;
  const isMenuWord = /^(menu|oi|ola|oii+|bom dia|boa tarde|boa noite)\b/.test(norm);
  const wantsHuman = /\b(humano|atendente|pessoa|suporte)\b/.test(norm) && norm.length < 40;

  if (!ctx.has_state || ctx.expired || ctx.step === "done" || isMenuWord) {
    return { step: "menu", topic: null, summary: "Menu inicial", paused: false, transfer: false, resolve: false, reply: BOT_MENU(row.name) };
  }
  if (wantsHuman && ctx.step !== "menu") return botTransfer(add("Pediu atendente humano"));

  switch (ctx.step) {
    case "menu": {
      let c = choice;
      if (!c) {
        if (/matricula|cadastro|inscrev/.test(norm)) c = 1;
        else if (/preco|valor|pagamento|mensalidade|quanto custa/.test(norm)) c = 3;
        else if (/aluno|login|senha|sistema|reuniao|aula online/.test(norm)) c = 4;
        else if (/humano|atendente/.test(norm)) c = 5;
        else if (/aula|horario|curso|ingles|espanhol/.test(norm)) c = 2;
      }
      if (c === 1) return { step: "matricula_idioma", topic: "matricula", summary: "Matrícula/cadastro", paused: false, reply: "Que ótimo! 🎒 Você quer se matricular em qual idioma?\n\n1️⃣ Inglês\n2️⃣ Espanhol\n3️⃣ Os dois" };
      if (c === 2) return { step: "aulas_idioma", topic: "aulas", summary: "Dúvida sobre aulas/horários", paused: false, reply: "Claro! Nossas aulas são 100% online, ao vivo com professor. Qual idioma você quer saber?\n\n1️⃣ Inglês\n2️⃣ Espanhol" };
      if (c === 3) return { step: "preco_idioma", topic: "preco", summary: "Preço/pagamento", paused: false, reply: "Posso te ajudar com isso. É para qual idioma?\n\n1️⃣ Inglês\n2️⃣ Espanhol" };
      if (c === 4) return { step: "aluno_problema", topic: "aluno", summary: "Aluno/dúvida no sistema", paused: false, reply: "Vamos resolver. Qual é o problema?\n\n1️⃣ Login ou senha\n2️⃣ Entrar na aula/reunião\n3️⃣ Atividade ou apostila\n4️⃣ Outro problema" };
      if (c === 5) return botTransfer("Pediu atendente humano no menu");
      return { step: "menu", topic: null, summary: prev || "Menu inicial", paused: false,
        reply: "Não entendi 😅 Digite só o número da opção:\n\n" + BOT_MENU(row.name).split("\n\n").slice(1).join("\n\n") };
    }
    case "matricula_idioma": {
      const idiomas = { 1: "Inglês", 2: "Espanhol", 3: "Inglês e Espanhol" };
      const idioma = idiomas[choice] || (/espanhol/.test(norm) ? "Espanhol" : /ingles/.test(norm) ? "Inglês" : null);
      if (!idioma) return { step: ctx.step, topic: ctx.topic, summary: prev, paused: false, reply: "Digite 1 para Inglês, 2 para Espanhol ou 3 para os dois." };
      return { step: "matricula_dados", topic: ctx.topic, summary: add(idioma), paused: false,
        reply: idioma + ", ótima escolha! Para adiantar seu cadastro, me diga seu nome completo e sua cidade/estado." };
    }
    case "matricula_dados": {
      const summary = add("Dados: " + text.slice(0, 200));
      return botTransfer(summary,
        "Recebido! ✅ Você também pode fazer a matrícula pelo site https://sb-idiomas.pages.dev (botão Quero me matricular) e a primeira aula experimental é gratuita. Já passei seus dados para um atendente continuar seu cadastro por aqui. 😊");
    }
    case "aulas_idioma": {
      const idioma = choice === 2 || /espanhol/.test(norm) ? "Espanhol" : choice === 1 || /ingles/.test(norm) ? "Inglês" : null;
      if (!idioma) return { step: ctx.step, topic: ctx.topic, summary: prev, paused: false, reply: "Digite 1 para Inglês ou 2 para Espanhol." };
      return { step: "aulas_agendar", topic: ctx.topic, summary: add(idioma), paused: false,
        reply: "As aulas de " + idioma + " são online e ao vivo, em horário combinado com o professor, e a primeira aula experimental é gratuita. 🎧\n\n1️⃣ Quero agendar a aula experimental gratuita\n2️⃣ Voltar ao menu\n3️⃣ Falar com atendente" };
    }
    case "aulas_agendar": {
      if (choice === 1) return botTransfer(add("Quer agendar aula experimental gratuita"),
        "Perfeito! Vou te passar para um atendente combinar o dia e horário da sua aula experimental gratuita. 😊");
      if (choice === 2) return { step: "menu", topic: null, summary: "Menu inicial", paused: false, reply: BOT_MENU(row.name) };
      if (choice === 3) return botTransfer(add("Pediu atendente"));
      return botTransfer(add("Dúvida: " + text.slice(0, 200)));
    }
    case "preco_idioma": {
      const idioma = choice === 2 || /espanhol/.test(norm) ? "Espanhol" : choice === 1 || /ingles/.test(norm) ? "Inglês" : null;
      if (!idioma && text.length > 12) return botTransfer(add("Dúvida: " + text.slice(0, 200)));
      if (!idioma) return { step: ctx.step, topic: ctx.topic, summary: prev, paused: false, reply: "Digite 1 para Inglês ou 2 para Espanhol." };
      return botTransfer(add(idioma),
        "Para " + idioma + ", um atendente vai te passar os valores e formas de pagamento certinhos, sem compromisso. A primeira aula experimental é gratuita. Já te passei para ele. 😊");
    }
    case "aluno_problema": {
      const tips = {
        1: "Para entrar, use seu login no formato nome.aluno@sbidiomas.edu.br e a senha que a escola te passou. Se esqueceu a senha, a escola redefine para você. 🔑",
        2: "Para entrar na aula: abra https://sb-idiomas.pages.dev, entre na sua conta e toque em Reunião na hora da aula. Deixe câmera e microfone liberados no navegador. 🎥",
        3: "As atividades ficam na aba Atividades da plataforma. Se veio pelo QR code da apostila, entre na sua conta que a missão abre direto; se aparecer aguardando, o professor ainda vai liberar. 📖",
      };
      if (tips[choice]) return { step: "aluno_resolvido", topic: ctx.topic, summary: add(["", "Login/senha", "Aula/reunião", "Atividade/apostila"][choice]), paused: false,
        reply: tips[choice] + "\n\nIsso resolveu?\n1️⃣ Sim, resolveu\n2️⃣ Não, quero atendente" };
      return botTransfer(add("Problema: " + text.slice(0, 200)));
    }
    case "aluno_resolvido": {
      if (choice === 1 || /^sim\b/.test(norm)) return { step: "done", topic: ctx.topic, summary: add("Resolvido pelo robô"), paused: false, resolve: true,
        reply: "Que bom! 😊 Se precisar de novo, digite menu. Bons estudos!" };
      return botTransfer(add("Não resolveu, quer atendente"));
    }
    default:
      return { step: "menu", topic: null, summary: "Menu inicial", paused: false, reply: BOT_MENU(row.name) };
  }
}

async function handleBot(row, env) {
  const contact = String(row.contact || "").replace(/\D/g, "");
  if (contact.length < 10) return;
  const ctx = await botRpc(env, "whatsapp_bot_context_v2", { p_contact: contact });
  if (!ctx) return;
  if (row.whatsapp_message_id && ctx.last_message_id === row.whatsapp_message_id) return; // duplicata
  const text = String(row.message || "").trim();
  // Nota da pesquisa de satisfação (número e/ou palavra): quem trata é insert_whatsapp_ticket; robô só encerra o estado.
  if (ctx.awaiting_rating && parseRatingAnswer(text)) {
    await botRpc(env, "whatsapp_bot_save_v2", {
      p_contact: contact, p_name: row.name, p_step: "done", p_topic: ctx.topic,
      p_summary: ctx.summary, p_paused: false, p_last_message_id: row.whatsapp_message_id,
      p_bot_message: null, p_bot_wa_id: null, p_transfer: false, p_resolve: false, p_summary_row: null,
    });
    return;
  }
  if (ctx.bot_enabled !== true) return; // robô desligado (padrão): conversa cai direto para humano assumir
  // Conversa finalizada por humano/auditada/nota: mensagem nova é dúvida
  // reaberta e fica Não lida/Aguardando para humano (Auditado é manual).
  // O robô não marca bot_handled nem tira da fila de não lidas.
  // Se quem finalizou foi o próprio robô, o menu pode reabrir normalmente.
  if (ctx.was_finished && ctx.latest_resolved_assignee !== "Robô SB" &&
      (!ctx.has_state || ctx.expired || ctx.step === "done")) return;
  if (ctx.has_human_open) return; // atendente assumiu: robô pausado
  if (ctx.paused && ctx.step === "human") return; // aguardando humano na fila

  const d = botDecide(ctx, row);
  if (!d) return;
  let waId = null, sent = false;
  if (d.reply && env.WHATSAPP_TOKEN) {
    try { waId = await botSendGraph(env, contact, d.reply); sent = true; }
    catch (err) { console.error("bot send failed", String(err && err.message || err)); }
  }
  const recorded = d.reply
    ? (sent ? d.reply : d.reply + "\n[Robô SB: mensagem não enviada — token do WhatsApp pendente]")
    : null;
  await botRpc(env, "whatsapp_bot_save_v2", {
    p_contact: contact, p_name: row.name, p_step: d.step, p_topic: d.topic || null,
    p_summary: d.summary || null, p_paused: !!d.paused, p_last_message_id: row.whatsapp_message_id,
    p_bot_message: recorded, p_bot_wa_id: waId,
    p_transfer: !!d.transfer, p_resolve: !!d.resolve, p_summary_row: d.summaryRow || null,
  });
}
