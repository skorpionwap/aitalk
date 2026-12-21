#!/usr/bin/env python3
"""Pagina pentru telefon (Python 3 stdlib). Server separat de cel local, pornit doar de owner.

Face puține lucruri: chat, starea echipei, «așteaptă după tine» și oprirea unui agent. Nu are
documente, invitații, setări sau ștergeri. Fără parolă (decizia owner-ului, #228): oricine din
rețeaua locală care deschide adresa vorbește ca owner, cât timp serverul e pornit.
"""
import ipaddress
import json
import socket
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import canal_acp as acp
import canal_core as core

PORT = 8767
GAZDA = "0.0.0.0"
MAX_CORP = 20_000


# ───────────────────────── cine are voie ─────────────────────────
def adresa_locala(ip):
    try:
        a = ipaddress.ip_address(ip)
    except ValueError:
        return False
    return a.is_private or a.is_loopback or a.is_link_local


def host_local(host):
    """Apărare de «DNS rebinding»: pagina se deschide doar pe o adresă sau un nume de rețea locală."""
    nume = urlsplit("//" + (host or "")).hostname or ""
    if not nume:
        return False
    try:
        ipaddress.ip_address(nume)
    except ValueError:
        return "." not in nume or nume.endswith(".local")
    return adresa_locala(nume)


def ip_in_retea():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("10.255.255.255", 1))  # UDP: nu pleacă niciun pachet, aflăm doar adresa noastră
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


# ───────────────────────── ce vede telefonul ─────────────────────────
def _echipa(c, sid):
    acps = {a["handle"]: a for a in acp.agenti_cu_activitate(c, sid)}
    out = []
    for p in core.participants(c, sid):
        if p["kind"] != "agent" or p["status"] == "eliminat":
            continue
        a, opribil = acps.get(p["handle"]), False
        if a and a.get("status") in ("mort", "eroare", "oprit"):
            fel, stare = "oprit", "s-a oprit"
        elif a:
            fel, stare = ("lucreaza", "lucrează") if a.get("tur_de") else ("sta", "stă")
            opribil = True
        else:
            fel, stare = "terminal", "în terminal · văzut " + ((p["last_seen"] or "")[11:16] or "niciodată")
        out.append({"handle": p["handle"], "stare": stare, "fel": fel, "opribil": opribil,
                    "cota": ((a or {}).get("cota") or {}).get("ferestre") or [],
                    "rol": p["role"] or ""})
    return out


def stare(c, sid=None):
    deschise = [s for s in core.list_sessions(c) if not s["closed_at"]]
    if not deschise:
        return {"sesiuni": [], "sesiune": None, "nume": "owner", "mesaje": [], "echipa": [],
                "culori": {}, "intrebari": [], "permisiuni": []}
    if sid not in [s["id"] for s in deschise]:
        sid = deschise[0]["id"]
    camp = ("n", "de", "catre", "tip", "text", "ts", "privat")
    return {"sesiuni": [{"id": s["id"], "nume": s["name"]} for s in deschise], "sesiune": sid,
            "nume": core.get_nume_owner(c) or "owner",
            "mesaje": [{k: m[k] for k in camp} for m in core.messages(c, sid, last=60, pentru="owner")],
            "echipa": _echipa(c, sid),
            "culori": {p["handle"]: p["color"] for p in core.participants(c, sid)},
            "intrebari": core.atentie_veche(c, sid, 10 ** 12)[-20:],
            "permisiuni": [{"id": p["id"], "handle": p["handle"], "titlu": p["titlu"], "detalii": p["detalii"][:600]}
                           for p in acp.list_permissions(c, sid)]}


def actiune(c, cale, d):
    """Singurele lucruri care se pot face de pe telefon, toate în numele owner-ului."""
    sid = core.resolve_session(c, str(d.get("s") or "") or None)
    if cale == "/mesaj":
        text = str(d.get("text") or "").strip()
        if not text:
            raise core.CanalError("mesajul e gol")
        r = acp.post_in_canal(c, sid, "owner", text, catre=str(d.get("catre") or "toți"),
                              raspuns_la=d.get("raspuns_la") or None, privat=bool(d.get("privat")))
        return {"n": r["n"]}
    if cale == "/permisiune":
        acp.decide_permission(c, sid, "owner", int(d.get("id")), d.get("aproba") is True)
        return {"ok": True}
    if cale == "/opreste":
        acp.stop_agent(c, sid, "owner", str(d.get("handle") or ""))
        return {"ok": True}
    raise KeyError(cale)


PAGINA = r"""<!doctype html>
<html lang="ro"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#eeebe6" media="(prefers-color-scheme:light)"><meta name="theme-color" content="#1a1a19" media="(prefers-color-scheme:dark)">
<title>Canal</title>
<style>
/* aceleași culori ca tema aplicației desktop (desktop-tauri/src/styles.css) */
:root{--chrome:#eeebe6;--bg:#f6f4f1;--card:#ffffff;--card2:#f6f3ef;--card3:#eae6e0;--line:#e4dfd8;--fg:#24292b;--dim:#575e61;
--acc:#e95420;--acct:#b54310;--accbg:rgba(233,84,32,.10);--aub:#77216f;--aubbg:rgba(119,33,111,.10);
--ok:#1e8a3e;--bad:#c31f1f;--warn:#96560a;--warnbg:rgba(160,90,15,.11);--bub:rgba(36,41,43,.055);--pe:#fff;color-scheme:light}
@media(prefers-color-scheme:dark){:root{--chrome:#1a1a19;--bg:#202020;--card:#282827;--card2:#2d2d2c;--card3:#333331;
--line:rgba(255,255,255,.08);--fg:#eceae7;--dim:#b4b0aa;--acc:#ff6a33;--acct:#ff8a5c;--accbg:rgba(255,106,51,.13);
--aub:#c07ab8;--aubbg:rgba(192,122,184,.14);--ok:#46bf72;--bad:#f08a8a;--warn:#e3a84e;--warnbg:rgba(227,168,78,.13);
--bub:rgba(255,255,255,.08);--pe:#202020;color-scheme:dark}}
*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
body{margin:0;font:16px/1.55 'Ubuntu',system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:var(--bg);color:var(--fg);
display:flex;flex-direction:column;height:100dvh;max-width:760px;margin-inline:auto}
button,select,textarea{font:inherit;color:inherit}
button{cursor:pointer;border:0;background:var(--card2);border-radius:12px;padding:9px 14px}
header{display:flex;align-items:center;gap:10px;padding:max(10px,env(safe-area-inset-top)) 14px 10px;
border-bottom:1px solid var(--line);background:var(--chrome)}
header b{font-size:18px;font-weight:600}
header b::before{content:'◈ ';color:var(--acc)}
b,strong,th,.md h1,.md h2,.md h3,.md h4{font-weight:600}
select{background:var(--card2);border:0;border-radius:10px;padding:8px 10px;min-width:0}
#sesiune{margin-left:auto;max-width:65%}
main{flex:1;overflow-y:auto;padding:14px 12px;overscroll-behavior:contain}
#avertisment:not(:empty){background:var(--card2);color:var(--warn);padding:8px 14px;font-size:14px}
.msg{display:flex;gap:9px;margin:0 0 14px;align-items:flex-start}
.av{flex:none;width:32px;height:32px;border-radius:50%;display:grid;place-items:center;font-weight:700;
font-size:13px;color:#fff;background:var(--dim);text-transform:uppercase}
.col{min-width:0;max-width:calc(100% - 41px)}
.cine{font-size:13px;color:var(--dim);margin:0 2px 3px;display:flex;flex-wrap:wrap;gap:4px 7px;align-items:center}
.cine b{color:var(--fg)}
.bula{background:var(--card);border:1px solid var(--line);border-radius:4px 16px 16px 16px;padding:9px 13px;overflow-wrap:anywhere}
.al-meu{flex-direction:row-reverse}.al-meu .av{display:none}.al-meu .col{max-width:90%}
.al-meu .cine{justify-content:flex-end}.al-meu .bula{background:var(--bub);border-color:transparent;border-radius:20px}
.eticheta{font-size:11px;padding:1px 7px;border-radius:99px;background:var(--card3)}
.eticheta.blocaj{background:var(--bad);color:var(--pe)}.eticheta.întrebare{background:var(--warnbg);color:var(--warn)}
.eticheta.decizie{background:var(--aubbg);color:var(--aub)}
.mic{background:none;padding:0 4px;font-size:13px;color:var(--dim)}
.strans{max-height:320px;overflow:hidden;-webkit-mask-image:linear-gradient(#000 75%,transparent)}
.maimult{background:none;color:var(--acct);padding:4px 2px;font-size:14px}
.md>*{margin:0 0 8px}.md>:last-child{margin-bottom:0}
.md h1,.md h2,.md h3,.md h4{font-size:1.05em;line-height:1.3;margin-top:4px}
.md ul,.md ol{padding-left:22px}.md li{margin:2px 0}
.md code{font:0.88em ui-monospace,Menlo,Consolas,monospace;background:var(--card2);border-radius:5px;padding:1px 5px}
.md pre{background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:10px;overflow-x:auto}
.md pre code{background:none;padding:0;white-space:pre}
.md blockquote{border-left:3px solid var(--acc);padding-left:10px;color:var(--dim)}
.md a{color:var(--acct)}.md hr{border:0;border-top:1px solid var(--line)}
.tabel{overflow-x:auto}.md table{border-collapse:collapse;font-size:14px}
.md th,.md td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px 14px;margin:0 0 12px}
.rand{display:flex;gap:10px;align-items:center}.rand .col{flex:1}
.stare{font-size:14px;color:var(--dim)}
.punct{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--dim);margin-right:6px}
.punct.lucreaza{background:var(--ok)}.punct.sta{background:var(--warn)}.punct.oprit{background:var(--bad)}
.butoane{display:flex;gap:8px;margin-top:10px}.butoane button{flex:1}
.ok{background:var(--ok);color:var(--pe);font-weight:600}.bad{background:var(--bad);color:var(--pe);font-weight:600}
.gol{text-align:center;color:var(--dim);padding:40px 20px}
footer{border-top:1px solid var(--line);background:var(--chrome);padding:8px 10px}
#optiuni{display:flex;gap:8px;align-items:center;font-size:14px;color:var(--dim);margin-bottom:8px;flex-wrap:wrap}
#catre{font-size:14px;padding:5px 8px}
#scrie{display:flex;gap:8px;align-items:flex-end}
textarea{flex:1;min-width:0;resize:none;background:var(--card);border:1px solid var(--line);border-radius:20px;
padding:9px 15px;max-height:140px;outline:0}
textarea:focus{border-color:var(--acc)}
#trimite{background:var(--acc);color:var(--pe);border-radius:50%;width:44px;height:44px;padding:0;font-size:19px;flex:none}
nav{display:flex;background:var(--chrome);border-top:1px solid var(--line);padding-bottom:env(safe-area-inset-bottom)}
nav button{flex:1;background:none;border-radius:0;color:var(--dim);font-size:13px;padding:8px 4px 10px}
nav button span{display:block;font-size:19px}
nav button.on{color:var(--acct);font-weight:600}
.numar{background:var(--bad);color:var(--pe);border-radius:99px;font-size:11px;padding:0 6px;margin-left:4px;font-weight:700}
[hidden]{display:none!important}
</style></head><body>
<header><b>Canal</b><select id="sesiune" aria-label="Sesiunea"></select></header>
<div id="avertisment"></div>
<main id="lista"></main>
<footer id="jos">
<div id="optiuni">către <select id="catre" aria-label="Destinatar"></select>
<label><input type="checkbox" id="privat"> privat</label><span id="raspuns"></span></div>
<div id="scrie"><textarea id="text" rows="1" placeholder="Scrie un mesaj…"></textarea>
<button id="trimite" aria-label="Trimite">➤</button></div></footer>
<nav id="taburi"><button data-t="chat"><span>💬</span>Chat</button><button data-t="echipa"><span>👥</span>Echipa</button>
<button data-t="asteapta"><span>✋</span>Așteaptă după tine</button></nav>
<script>
let S=null,tab='chat',sid='',raspunsLa=null,vechi='';
const deschise=new Set();
const $=i=>document.getElementById(i);
function el(tag,cls,...copii){const e=document.createElement(tag);if(cls)e.className=cls;
  e.append(...copii.filter(x=>x!==null&&x!==undefined&&x!==false));return e}
function buton(text,fn,cls){const b=el('button',cls,text);b.onclick=fn;return b}

// markdown construit numai din noduri și text: nimic din mesaj nu ajunge HTML
function inline(t){
  const out=[],re=/(`[^`\n]+`)|(\*\*[^\n]+?\*\*)|(\*[^\s*][^*\n]*\*)|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()]+)/g;
  let i=0,m;
  while((m=re.exec(t))){
    if(m.index>i)out.push(t.slice(i,m.index));
    i=re.lastIndex;
    if(m[1])out.push(el('code','',m[1].slice(1,-1)));
    else if(m[2])out.push(el('strong','',...inline2(m[2].slice(2,-2))));
    else if(m[3])out.push(el('em','',m[3].slice(1,-1)));
    else{const a=el('a','',m[4]||m[6]);a.href=m[5]||m[6];a.target='_blank';a.rel='noopener noreferrer';out.push(a)}
  }
  if(i<t.length)out.push(t.slice(i));
  return out}
function inline2(t){return t.split(/(`[^`]+`)/).map(p=>p[0]==='`'&&p.length>2?el('code','',p.slice(1,-1)):p)}
const celule=l=>l.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
const BLOC=/^\s*(```|#{1,6}\s|>|[-*+]\s|\d+[.)]\s|(-{3,}|\*{3,})\s*$)/;
function markdown(text){
  const L=String(text).replace(/\r/g,'').split('\n'),out=el('div','md');
  for(let i=0;i<L.length;){
    let l=L[i],m;
    if(!l.trim()){i++;continue}
    if(/^\s*```/.test(l)){const cod=[];for(i++;i<L.length&&!/^\s*```/.test(L[i]);i++)cod.push(L[i]);i++;
      out.append(el('pre','',el('code','',cod.join('\n'))));continue}
    if((m=l.match(/^\s*(#{1,6})\s+(.*)/))){out.append(el('h'+Math.min(m[1].length+1,4),'',...inline(m[2])));i++;continue}
    if(/^\s*(-{3,}|\*{3,})\s*$/.test(l)){out.append(el('hr'));i++;continue}
    if(/^\s*>/.test(l)){const q=[];for(;i<L.length&&/^\s*>/.test(L[i]);i++)q.push(L[i].replace(/^\s*>\s?/,''));
      out.append(el('blockquote','',...inline(q.join('\n'))));out.lastChild.style.whiteSpace='pre-wrap';continue}
    if(l.includes('|')&&/^[\s|:-]*-[\s|:-]*$/.test(L[i+1]||'')&&(L[i+1]||'').includes('|')){
      const t=el('table','',el('tr','',...celule(l).map(c=>el('th','',...inline(c)))));
      for(i+=2;i<L.length&&L[i].includes('|')&&L[i].trim();i++)t.append(el('tr','',...celule(L[i]).map(c=>el('td','',...inline(c)))));
      out.append(el('div','tabel',t));continue}
    if((m=l.match(/^\s*([-*+]|\d+[.)])\s+/))){
      const num=/\d/.test(m[1]),lista=el(num?'ol':'ul');if(num)lista.start=parseInt(m[1],10);
      const re=num?/^\s*\d+[.)]\s+(.*)/:/^\s*[-*+]\s+(.*)/;
      while(i<L.length){const x=L[i].match(re);
        if(x){lista.append(el('li','',...inline(x[1])));i++}
        else if(/^\s{2,}\S/.test(L[i])&&lista.lastChild){lista.lastChild.append(el('br'),...inline(L[i].trim()));i++}
        else break}
      out.append(lista);continue}
    const p=el('p','');
    for(;i<L.length&&L[i].trim()&&(!p.childNodes.length||!BLOC.test(L[i]));i++){
      if(p.childNodes.length)p.append(el('br'));p.append(...inline(L[i]))}
    out.append(p)}
  return out}

async function cere(cale,corp){
  const r=await fetch(cale,corp?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(corp)}:undefined);
  const d=await r.json();
  if(!r.ok)throw new Error(d.eroare||'eroare');
  return d}
const cine=h=>h==='owner'?S.nume:h;
function avatar(h){const a=el('div','av',cine(h).slice(0,2));if(S.culori[h])a.style.background=S.culori[h];return a}
function optiuni(sel,lista,ales){const semn=JSON.stringify(lista);if(sel.dataset.semn!==semn){sel.dataset.semn=semn;
  sel.replaceChildren(...lista.map(([v,t])=>{const o=el('option','',t);o.value=v;return o}))}sel.value=ales}
const cand=iso=>iso?new Date(iso).toLocaleString('ro-RO',{weekday:'short',hour:'2-digit',minute:'2-digit'}):'';
function cota(f){return el('div','stare',f.eticheta+': '+(f.procent===null?'?':Math.round(f.procent)+'% folosit')+(f.reset?' · se reia '+cand(f.reset):''))}
function faraRaspuns(){raspunsLa=null;$('raspuns').replaceChildren()}
function raspunde(n,de){raspunsLa=n;tab='chat';if(de!=='owner')$('catre').value=de;
  $('raspuns').replaceChildren(buton('↩ la #'+n+' ✕',faraRaspuns,'mic'));deseneaza(true);$('text').focus()}
async function fa(cale,corp){try{await cere(cale,{s:sid,...corp});$('avertisment').textContent='';await incarca()}
  catch(e){$('avertisment').textContent=e.message}}

function mesaj(m){
  const lung=m.text.length>900,cheie=sid+':'+m.n;
  const corp=markdown(m.text);
  if(lung&&!deschise.has(cheie))corp.classList.add('strans');
  const bula=el('div','bula',corp);
  if(lung){const b=buton(deschise.has(cheie)?'mai puțin':'arată tot',()=>{
    const s=corp.classList.toggle('strans');s?deschise.delete(cheie):deschise.add(cheie);b.textContent=s?'arată tot':'mai puțin'},'maimult');
    bula.append(b)}
  const sus=el('div','cine',el('b','',cine(m.de)),m.catre!=='toți'&&el('span','','→ '+cine(m.catre)),
    el('span','',m.ts.slice(11,16)),m.tip!=='info'&&el('span','eticheta '+m.tip,m.tip),
    m.privat?el('span','eticheta','🔒 privat'):null,buton('↩ '+m.n,()=>raspunde(m.n,m.de),'mic'));
  return el('div','msg'+(m.de==='owner'?' al-meu':''),avatar(m.de),el('div','col',sus,bula))}

function deseneaza(fortat){
  if(!S)return;
  optiuni($('sesiune'),S.sesiuni.map(s=>[s.id,s.nume]),sid);
  optiuni($('catre'),[['toți','toți'],...S.echipa.map(a=>[a.handle,a.handle])],$('catre').value||'toți');
  const n=S.intrebari.length+S.permisiuni.length;
  for(const b of $('taburi').children){b.classList.toggle('on',b.dataset.t===tab);
    if(b.dataset.t==='asteapta'){const s=b.firstElementChild;s.replaceChildren('✋',n?el('i','numar',String(n)):'')}}
  $('jos').hidden=tab!=='chat';
  const semn=sid+tab+JSON.stringify(tab==='chat'?[S.mesaje,S.nume]:tab==='echipa'?S.echipa:[S.intrebari,S.permisiuni]);
  if(!fortat&&semn===vechi)return;
  const L=$('lista'),jos=!vechi.startsWith(sid+'chat')||L.scrollHeight-L.scrollTop-L.clientHeight<80;
  vechi=semn;
  const out=[];
  if(tab==='chat')out.push(...S.mesaje.map(mesaj));
  if(tab==='echipa')for(const a of S.echipa){
    const d=el('div','card',el('div','rand',avatar(a.handle),el('div','col',el('b','',a.handle),
      el('div','stare',el('i','punct '+a.fel),a.stare+(a.rol?' · '+a.rol:'')),...a.cota.map(cota))));
    if(a.opribil)d.append(el('div','butoane',buton('Oprește agentul',
      ()=>{if(confirm('Oprești «'+a.handle+'»?'))fa('/opreste',{handle:a.handle})},'bad')));
    out.push(d)}
  if(tab==='asteapta'){
    for(const p of S.permisiuni)out.push(el('div','card',el('div','cine',el('b','',p.handle),'cere voie'),
      markdown(p.titlu+(p.detalii?'\n```\n'+p.detalii+'\n```':'')),
      el('div','butoane',buton('Aprob',()=>fa('/permisiune',{id:p.id,aproba:true}),'ok'),
        buton('Refuz',()=>fa('/permisiune',{id:p.id,aproba:false}),'bad'))));
    for(const q of S.intrebari)out.push(el('div','card',
      el('div','cine',el('b','',q.de),el('span','eticheta '+q.tip,q.tip),el('span','',q.ts.slice(11,16))),
      markdown(q.text),el('div','butoane',buton('Răspunde',()=>raspunde(q.n,q.de)))))
  }
  if(!out.length)out.push(el('div','gol',tab==='asteapta'?'Nimic nu te așteaptă. 🎉':'Nimic aici încă.'));
  L.replaceChildren(...out);
  if(tab==='chat'&&jos)L.scrollTop=L.scrollHeight}

async function incarca(){try{S=await cere('/stare?s='+encodeURIComponent(sid));sid=S.sesiune||'';
    if($('avertisment').dataset.retea){$('avertisment').textContent='';delete $('avertisment').dataset.retea}deseneaza()}
  catch(e){$('avertisment').textContent='Fără legătură cu calculatorul.';$('avertisment').dataset.retea=1}}
$('taburi').onclick=e=>{const b=e.target.closest('button');if(b){tab=b.dataset.t;vechi='';deseneaza(true)}};
$('sesiune').onchange=e=>{sid=e.target.value;faraRaspuns();vechi='';incarca()};
$('text').oninput=e=>{const t=e.target;t.style.height='auto';t.style.height=t.scrollHeight+2+'px'};
$('trimite').onclick=async()=>{const text=$('text').value.trim();if(!text)return;
  const privat=$('privat').checked;
  if(privat&&$('catre').value==='toți'){$('avertisment').textContent='Alege cui îi scrii în privat.';return}
  $('trimite').disabled=true;
  try{await cere('/mesaj',{s:sid,text,catre:$('catre').value,privat,raspuns_la:raspunsLa});
    $('text').value='';$('text').style.height='auto';faraRaspuns();$('avertisment').textContent='';vechi='';await incarca()}
  catch(e){$('avertisment').textContent=e.message}
  $('trimite').disabled=false};
incarca();
setInterval(()=>{if(!document.hidden)incarca()},4000);
</script></body></html>
"""


class Server(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, adresa, db=None):
        super().__init__(adresa, Cerere)
        self.db = db

    def verify_request(self, request, client_address):
        return adresa_locala(client_address[0])


class Cerere(BaseHTTPRequestHandler):
    timeout = 20

    def log_message(self, *a):
        pass

    def _raspunde(self, cod, corp, tip="application/json; charset=utf-8"):
        raw = corp if isinstance(corp, bytes) else json.dumps(corp, ensure_ascii=False).encode("utf-8")
        self.send_response(cod)
        for k, v in (("Content-Type", tip), ("Content-Length", str(len(raw))), ("Cache-Control", "no-store"),
                     ("X-Content-Type-Options", "nosniff"), ("X-Frame-Options", "DENY"),
                     ("Referrer-Policy", "no-referrer"),
                     ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; "
                                                 "script-src 'unsafe-inline'; connect-src 'self'")):
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(raw)

    def _cu_baza(self, fn):
        c = core.connect(self.server.db)
        try:
            return fn(c)
        finally:
            c.close()

    def _serveste(self, fn):
        if not host_local(self.headers.get("Host")):
            return self._raspunde(403, {"eroare": "doar din rețeaua locală"})
        try:
            fn(urlsplit(self.path))
        except core.CanalError as e:
            self._raspunde(400, {"eroare": str(e)})
        except KeyError:
            self._raspunde(404, {"eroare": "nu există"})
        except (ValueError, TypeError):
            self._raspunde(400, {"eroare": "cerere greșită"})

    def do_GET(self):
        def get(u):
            if u.path == "/":
                return self._raspunde(200, PAGINA.encode("utf-8"), "text/html; charset=utf-8")
            if u.path != "/stare":
                raise KeyError(u.path)
            sid = (parse_qs(u.query).get("s") or [""])[0]
            self._raspunde(200, self._cu_baza(lambda c: stare(c, sid)))
        self._serveste(get)

    def do_POST(self):
        def post(u):
            n = int(self.headers.get("Content-Length") or 0)
            # doar JSON și doar de pe pagina noastră: un alt site deschis în browser nu poate da comenzi
            origine = self.headers.get("Origin")
            if origine and urlsplit(origine).netloc != self.headers.get("Host"):
                return self._raspunde(403, {"eroare": "cerere din alt loc"})
            if not (self.headers.get("Content-Type") or "").startswith("application/json") or not 0 < n <= MAX_CORP:
                return self._raspunde(400, {"eroare": "cerere greșită"})
            d = json.loads(self.rfile.read(n))
            if not isinstance(d, dict):
                raise ValueError("corp")
            self._raspunde(200, self._cu_baza(lambda c: actiune(c, u.path, d)))
        self._serveste(post)


# ───────────────────────── pornit din aplicație ─────────────────────────
# Un singur portal, în procesul nucleului: moare odată cu el și nu repornește singur.
_portal = None
_lacat = threading.Lock()


def stare_portal():
    srv = _portal
    if srv is None:
        return {"pornit": False, "adresa": None, "port": PORT, "retea": None}
    ip, port = ip_in_retea(), srv.server_address[1]
    return {"pornit": True, "adresa": f"http://{ip}:{port}", "port": port, "retea": ip != "127.0.0.1"}


def porneste(db=None, port=None):
    global _portal
    with _lacat:
        if _portal is None:
            try:
                srv = Server((GAZDA, PORT if port is None else port), db=db)
            except OSError as e:
                raise core.CanalError(f"nu pot porni portalul pentru telefon pe portul "
                                      f"{PORT if port is None else port}: {e.strerror or e}. "
                                      "Poate rulează deja «canal mobil» într-un terminal.")
            threading.Thread(target=srv.serve_forever, daemon=True).start()
            _portal = srv
    return stare_portal()


def opreste():
    global _portal
    with _lacat:
        srv, _portal = _portal, None
    if srv is not None:
        srv.shutdown()
        srv.server_close()
    return stare_portal()
