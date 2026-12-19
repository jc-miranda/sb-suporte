import base64, json, subprocess, sys, pathlib, math
sys.path.insert(0, "/home/hatch/workspace/small-school-big-english/blake3pkg")
sys.path.insert(0, "/home/hatch/workspace/small-school-big-english/pypkg")
from blake3 import blake3
import brotli

PROJECT = "sb-suporte"
FILE = pathlib.Path("/home/hatch/workspace/sb-suporte/index.html")
data = FILE.read_bytes()
b64 = base64.b64encode(data).decode()
h = blake3((b64 + "html").encode()).hexdigest()[:32]
ALPH = ''.join(chr(c) for c in range(32, 127) if chr(c) not in '"\\')
gz = brotli.compress(data, quality=11)
parts = []
for i in range(0, len(gz), 256):
    chunk = gz[i:i+256]
    w = math.ceil(len(chunk)*8/math.log2(93))
    v = int.from_bytes(chunk, 'big'); t = ''
    for _ in range(w):
        t = ALPH[v % 93] + t; v //= 93
    parts.append(t)
enc = ''.join(parts)
chunks = [enc[i:i+80000] for i in range(0, len(enc), 80000)]
print("bytes", len(data), "brotli", len(gz), "enc", len(enc), "chunks", len(chunks), "hash", h)

def cf(code):
    o = subprocess.run(["/opt/hatch/bin/cloudflare", "execute", "--arguments-json", json.dumps({"code": code})],
                       capture_output=True, text=True, timeout=300)
    print(o.stdout[-1500:])
    if o.stderr:
        print(o.stderr[-500:], file=sys.stderr)
    return o.stdout

# 1) create project if missing + KV namespace for chunk staging
out = cf("""async()=>{let proj;try{const r=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/pages/projects/sb-suporte`});proj=r.result.name}catch(e){const r=await cloudflare.request({method:"POST",path:`/accounts/${accountId}/pages/projects`,body:{name:"sb-suporte",production_branch:"main"}});proj=r.result.name}const list=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/storage/kv/namespaces`});let found=(list.result||[]).find(n=>n.title==="sb-suporte-deploy-tmp");if(!found){const kv=await cloudflare.request({method:"POST",path:`/accounts/${accountId}/storage/kv/namespaces`,body:{title:"sb-suporte-deploy-tmp"}});found=kv.result}return{proj,kv:found.id}}""")
import re
m = re.search(r'kv\\":\s*\\"([0-9a-f]+)\\"', out) or re.search(r'"kv":\s*"([0-9a-f]+)"', out)
if not m:
    print("KV create failed"); sys.exit(1)
kv_id = m.group(1)
print("kv_id", kv_id)

# 2) upload chunks to KV
for i, ch in enumerate(chunks):
    code = """async()=>{const r=await cloudflare.request({method:"PUT",path:`/accounts/${accountId}/storage/kv/namespaces/__KV__/values/chunk__I__`,body:__CHUNK__,contentType:"text/plain"});return r.success}""".replace("__KV__", kv_id).replace("__I__", str(i)).replace("__CHUNK__", json.dumps(ch))
    out = cf(code)
    if "true" not in out:
        print("chunk", i, "failed"); sys.exit(1)
    print("chunk", i, "ok")

# 3) assemble in JS, upload Pages asset, deploy, cleanup KV
code = """async()=>{const KV="__KV__",N=__N__,L=__L__,HASH="__HASH__";let A="";for(let c=32;c<127;c++){let x=String.fromCharCode(c);if(x!='"'&&x!="\\\\")A+=x}let M={};for(let q=0;q<93;q++)M[A[q]]=q;let s="";for(let i=0;i<N;i++){let v=null;for(let a=0;a<12&&v===null;a++){try{const r=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/storage/kv/namespaces/${KV}/values/chunk${i}`});v=typeof r==="string"?r:(r.result||null)}catch(e){await new Promise(res=>setTimeout(res,5000))}}if(v===null)return{step:"kv-read",chunk:i};s+=v}function D(s,t){let out=new Uint8Array(t),o=0;for(let q=0;q<s.length;){let n=Math.min(256,t-o),w=Math.ceil(n*8/Math.log2(93)),v=0n;for(let j=0;j<w;j++)v=v*93n+BigInt(M[s[q+j]]);q+=w;for(let j=n-1;j>=0;j--){out[o+j]=Number(v&255n);v>>=8n}o+=n}return out}const tok=await cloudflare.request({method:"GET",path:`/accounts/${accountId}/pages/projects/sb-suporte/upload-token`});const H={Authorization:`Bearer ${tok.result.jwt}`,"Content-Type":"application/json"},B="https://api.cloudflare.com/client/v4/pages/assets";let r=await fetch(B+"/check-missing",{method:"POST",headers:H,body:JSON.stringify({hashes:[HASH]})}),j=await r.json();if(!j.success)return{step:"check",j};if(j.result.includes(HASH)){const buf=await new Response(new Blob([D(s,L)]).stream().pipeThrough(new DecompressionStream("brotli"))).arrayBuffer();const u=new Uint8Array(buf);let x="";for(let k=0;k<u.length;k+=32768)x+=String.fromCharCode.apply(null,u.subarray(k,k+32768));r=await fetch(B+"/upload",{method:"POST",headers:H,body:JSON.stringify([{key:HASH,value:btoa(x),metadata:{contentType:"text/html; charset=utf-8"},base64:true}])});j=await r.json();if(!j.success)return{step:"upload",j}}r=await fetch(B+"/upsert-hashes",{method:"POST",headers:H,body:JSON.stringify({hashes:[HASH]})});j=await r.json();if(!j.success)return{step:"upsert",j};const form=new FormData();form.append("manifest",JSON.stringify({"/index.html":HASH}));form.append("branch","main");form.append("commit_message","SB Suporte");const dep=await cloudflare.request({method:"POST",path:`/accounts/${accountId}/pages/projects/sb-suporte/deployments`,body:form});try{await cloudflare.request({method:"DELETE",path:`/accounts/${accountId}/storage/kv/namespaces/${KV}`})}catch(e){}return{id:dep.result.id,url:dep.result.url,environment:dep.result.environment,stage:dep.result.latest_stage}}"""
code = code.replace("__KV__", kv_id).replace("__N__", str(len(chunks))).replace("__L__", str(len(gz))).replace("__HASH__", h)
out = cf(code)
print("DONE")
