import base64, json, os, shutil, subprocess, sys, pathlib, math, re
ROOT = pathlib.Path(__file__).resolve().parent
for _p in [*os.environ.get("SB_EXTRA_PKGS", "").split(os.pathsep),
           str(ROOT / "blake3pkg"), str(ROOT / "pypkg"),
           str(ROOT.parent / "small-school-big-english" / "blake3pkg"),
           str(ROOT.parent / "small-school-big-english" / "pypkg")]:
    if _p and pathlib.Path(_p).is_dir() and _p not in sys.path:
        sys.path.insert(0, _p)
from blake3 import blake3
import brotli
CF_BIN = os.environ.get("CLOUDFLARE_BIN") or shutil.which("cloudflare") or ("/opt/hatch/bin/cloudflare" if os.path.exists("/opt/hatch/bin/cloudflare") else "")
if not CF_BIN:
    sys.exit("Defina CLOUDFLARE_BIN com o caminho do CLI cloudflare (ex.: /opt/hatch/bin/cloudflare).")
PROJECT="sb-suporte"
ASSETS=[("/index.html","text/html; charset=utf-8"),("/supabase.min.js","application/javascript; charset=utf-8"),("/manifest.webmanifest","application/manifest+json"),("/sw.js","application/javascript; charset=utf-8"),("/icon-192.png","image/png"),("/icon-512.png","image/png"),("/icon-maskable-512.png","image/png"),("/tudo-atendido.svg","image/svg+xml"),("/tudo-atendido-dark.svg","image/svg+xml"),("/icone.svg","image/svg+xml")]
bundle=[]
for path,ctype in ASSETS:
 data=(ROOT/path[1:]).read_bytes(); b64=base64.b64encode(data).decode(); ext=path.rsplit(".",1)[-1]
 bundle.append({"path":path,"hash":blake3((b64+ext).encode()).hexdigest()[:32],"contentType":ctype,"b64":b64})
raw=json.dumps(bundle).encode(); gz=brotli.compress(raw,quality=11)
ALPH=''.join(chr(c) for c in range(32,127) if chr(c) not in '"\\'); parts=[]
for i in range(0,len(gz),256):
 chunk=gz[i:i+256]; w=math.ceil(len(chunk)*8/math.log2(93)); v=int.from_bytes(chunk,'big'); t=''
 for _ in range(w): t=ALPH[v%93]+t; v//=93
 parts.append(t)
enc=''.join(parts); chunks=[enc[i:i+80000] for i in range(0,len(enc),80000)]
print("assets",[(a["path"],a["hash"]) for a in bundle],"brotli",len(gz),"chunks",len(chunks))
def cf(code):
 o=subprocess.run([CF_BIN,"execute","--arguments-json",json.dumps({"code":code})],capture_output=True,text=True,timeout=300)
 print(o.stdout[-2000:]);
 if o.stderr: print(o.stderr[-500:],file=sys.stderr)
 return o.stdout
out=cf("""async()=>{const list=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/storage/kv/namespaces`});let found=(list.result||[]).find(n=>n.title==="sb-suporte-deploy-tmp");if(!found){const kv=await cloudflare.request({method:"POST",path:`/accounts/${accountId}/storage/kv/namespaces`,body:{title:"sb-suporte-deploy-tmp"}});found=kv.result}return{kv:found.id}}""")
m=re.search(r'kv\\":\s*\\"([0-9a-f]+)\\"',out) or re.search(r'"kv":\s*"([0-9a-f]+)"',out)
if not m: print("KV failed");sys.exit(1)
kv=m.group(1)
for i,ch in enumerate(chunks):
 code="""async()=>{const r=await cloudflare.request({method:"PUT",path:`/accounts/${accountId}/storage/kv/namespaces/__KV__/values/chunk__I__`,body:__CHUNK__,contentType:"text/plain"});return r.success}""".replace("__KV__",kv).replace("__I__",str(i)).replace("__CHUNK__",json.dumps(ch))
 if "true" not in cf(code): print("chunk failed",i);sys.exit(1)
 print("chunk",i,"ok")
code=r"""async()=>{const KV="__KV__",N=__N__,L=__L__;let A="";for(let c=32;c<127;c++){let x=String.fromCharCode(c);if(x!='"'&&x!="\\")A+=x}let M={};for(let q=0;q<93;q++)M[A[q]]=q;let s="";for(let i=0;i<N;i++){let v=null;for(let a=0;a<12&&v===null;a++){try{const r=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/storage/kv/namespaces/${KV}/values/chunk${i}`});v=typeof r==="string"?r:(r.result||null)}catch(e){await new Promise(res=>setTimeout(res,5000))}}if(v===null)return{step:"kv",chunk:i};s+=v}function D(s,t){let out=new Uint8Array(t),o=0;for(let q=0;q<s.length;){let n=Math.min(256,t-o),w=Math.ceil(n*8/Math.log2(93)),v=0n;for(let j=0;j<w;j++)v=v*93n+BigInt(M[s[q+j]]);q+=w;for(let j=n-1;j>=0;j--){out[o+j]=Number(v&255n);v>>=8n}o+=n}return out}const raw=await new Response(new Blob([D(s,L)]).stream().pipeThrough(new DecompressionStream("brotli"))).text();const items=JSON.parse(raw);const tok=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/pages/projects/sb-suporte/upload-token`});const H={Authorization:`Bearer ${tok.result.jwt}`,"Content-Type":"application/json"},B="https://api.cloudflare.com/client/v4/pages/assets",hashes=items.map(i=>i.hash);let r=await fetch(B+"/check-missing",{method:"POST",headers:H,body:JSON.stringify({hashes})}),j=await r.json();if(!j.success)return{step:"check",j};const miss=new Set(j.result),up=items.filter(i=>miss.has(i.hash)).map(i=>({key:i.hash,value:i.b64,metadata:{contentType:i.contentType},base64:true}));if(up.length){r=await fetch(B+"/upload",{method:"POST",headers:H,body:JSON.stringify(up)});j=await r.json();if(!j.success)return{step:"upload",j}}r=await fetch(B+"/upsert-hashes",{method:"POST",headers:H,body:JSON.stringify({hashes})});j=await r.json();if(!j.success)return{step:"upsert",j};const manifest={};for(const i of items)manifest[i.path]=i.hash;const form=new FormData();form.append("manifest",JSON.stringify(manifest));form.append("_headers",new Blob([__HEADERS__],{type:"text/plain"}),"_headers");form.append("branch","main");form.append("commit_message","SB Suporte mobile PWA");const dep=await cloudflare.request({method:"POST",path:`/accounts/${accountId}/pages/projects/sb-suporte/deployments`,body:form});try{await cloudflare.request({method:"DELETE",path:`/accounts/${accountId}/storage/kv/namespaces/${KV}`})}catch(e){}return{id:dep.result.id,url:dep.result.url,environment:dep.result.environment,stage:dep.result.latest_stage,files:Object.keys(manifest)}}"""
code=code.replace("__HEADERS__",json.dumps((ROOT/"_headers").read_text())).replace("__KV__",kv).replace("__N__",str(len(chunks))).replace("__L__",str(len(gz)))
cf(code);print("DONE")
