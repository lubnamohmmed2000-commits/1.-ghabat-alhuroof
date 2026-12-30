const http = require("http");
const crypto = require("crypto");

const PORT = process.env.PORT || 3000;
const HOST_KEY = process.env.HOST_KEY || "1234";
const ALL_LETTERS = "ابتثجحخدذرزسشصضطظعغفقكلمنهوي".split("");
const FIELDS = ["human", "animal", "object", "plant", "country"];
const LABELS = { human: "👤 إنسان", animal: "🦁 حيوان", object: "📦 جماد", plant: "🌿 نبات", country: "🌍 بلاد" };

let room = freshRoom();
function freshRoom() {
  return { phase: "lobby", letter: "", usedLetters: [], durationSec: 30, endsAt: null, round: 0, players: new Map() };
}
function now() { return Date.now(); }
function maybeEnd() {
  if (room.phase === "writing" && room.endsAt && now() >= room.endsAt) {
    applyRoundScores();
    room.phase = "revealed";
    room.endsAt = null;
  }
}

function cleanText(s) {
  return String(s || "").trim().replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/\s+/g, " ");
}
function normChar(ch) {
  return String(ch || "").replace(/[إأآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ؤ/g, "و").replace(/ئ/g, "ي");
}
function normWord(s) {
  return cleanText(s).replace(/^ال/, "").split("").map(normChar).join("").replace(/ة$/, "ه");
}
function isPlausibleArabicWord(lettersOnly) {
  if (lettersOnly.length < 3 || lettersOnly.length > 18) return false;
  if (/(.)\1\1/.test(lettersOnly)) return false;
  const u = new Set(lettersOnly.split(""));
  if (u.size < 2 || (lettersOnly.length >= 4 && u.size < 3)) return false;
  if (/[ضظثذغخ]{3,}|[طظصض]{3,}|[قكغخ]{3,}/.test(lettersOnly)) return false;
  return true;
}
function isValidAnswer(word) {
  const cleaned = cleanText(word);
  if (!cleaned) return false;
  const lettersOnly = cleaned.replace(/^ال/, "").trim().replace(/[^ء-ي]/g, "");
  if (lettersOnly.length < 3 || /^(.)\1+$/.test(lettersOnly)) return false;
  if (normChar(lettersOnly[0]) !== normChar(room.letter)) return false;
  const parts = cleaned.split(" ").map(p => p.replace(/^ال/, "").replace(/[^ء-ي]/g, "")).filter(Boolean);
  return parts.length > 0 && parts.every(isPlausibleArabicWord);
}

function calcRoundScores() {
  const counts = {};
  for (const p of room.players.values())
    for (const f of FIELDS)
      if (isValidAnswer(p.answers[f])) {
        const k = f + ":" + normWord(p.answers[f]);
        counts[k] = (counts[k] || 0) + 1;
      }
  const out = {};
  for (const p of room.players.values()) {
    out[p.id] = {};
    let total = 0;
    for (const f of FIELDS) {
      if (!isValidAnswer(p.answers[f])) out[p.id][f] = 0;
      else {
        const k = f + ":" + normWord(p.answers[f]);
        const pts = counts[k] > 1 ? 5 : 10;
        out[p.id][f] = pts;
        total += pts;
      }
    }
    out[p.id].roundTotal = total;
  }
  return out;
}

function applyRoundScores() {
  const sc = calcRoundScores();
  for (const p of room.players.values()) {
    if (!p.scoredThisRound && sc[p.id]) {
      p.totalScore = (p.totalScore || 0) + sc[p.id].roundTotal;
      p.lastRoundScore = sc[p.id];
      p.scoredThisRound = true;
    }
  }
}

function publicState(viewer) {
  maybeEnd();
  const isHost = viewer === "host";
  const list = isHost ? [...room.players.values()].sort((a, b) => (b.totalScore || 0) - (a.totalScore || 0)) : [...room.players.values()];
  return {
    phase: room.phase, letter: room.letter, usedCount: room.usedLetters.length, totalLetters: ALL_LETTERS.length,
    durationSec: room.durationSec, endsAt: room.endsAt, round: room.round, serverNow: now(),
    players: list.map(p => {
      const isMe = viewer === p.id;
      return {
        id: p.id, name: p.name, finished: p.finished,
        tabLeaves: isHost ? (p.tabLeaves || 0) : 0,
        away: isHost ? !!p.away : false,
        filled: isHost ? FIELDS.filter(f => cleanText(p.answers[f]).length >= 3).length : 0,
        answers: (isHost || (isMe && room.phase !== "writing")) ? p.answers : null,
        lastRoundScore: ((isHost || isMe) && room.phase === "revealed") ? p.lastRoundScore : null,
        totalScore: (isHost || isMe) ? (p.totalScore || 0) : null
      };
    })
  };
}

function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" ? body : JSON.stringify(body));
}
function readJson(req) {
  return new Promise(resolve => {
    let data = "";
    req.on("data", c => { data += c; if (data.length > 1e6) req.destroy(); });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { resolve({}); } });
  });
}
const isHost = req => req.headers["x-host-key"] === HOST_KEY;
function playerByToken(token) {
  for (const p of room.players.values()) if (p.token === token) return p;
  return null;
}

const page = host => `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>غابة الحروف</title>
<style>
*{box-sizing:border-box}
body{font-family:system-ui,-apple-system,sans-serif;background:radial-gradient(circle at top,#141d3b 0%,#070913 75%);color:#f4f7ff;margin:0;padding:14px;min-height:100vh}
.card{max-width:600px;margin:auto;background:rgba(16,21,40,0.95);border:1px solid #f5c54255;border-radius:24px;padding:20px;box-shadow:0 12px 40px #000b}
.top{display:flex;justify-content:space-between;align-items:center;margin-bottom:8px}
h1{margin:0;font-size:24px;color:#f5c542}
.snd{width:auto;padding:6px 12px;margin:0;background:#1e2749;border:1px solid #f5c54255;border-radius:12px;color:#fff;cursor:pointer}
.lbox{width:110px;height:110px;margin:10px auto;border-radius:26px;background:linear-gradient(145deg,#1b254a,#0b0f22);border:2px solid #f5c542;box-shadow:0 0 22px #f5c54266;display:flex;align-items:center;justify-content:center;font-size:66px;font-weight:900;color:#f5c542}
.pop{animation:pop .4s ease}
@keyframes pop{0%{transform:scale(.5)}70%{transform:scale(1.12)}100%{transform:scale(1)}}
.meta{text-align:center;color:#8e9bc2;font-size:13px;margin-bottom:6px}
.pwrap{width:100%;height:8px;background:#ffffff1a;border-radius:10px;overflow:hidden;margin:8px 0}
.pbar{height:100%;background:linear-gradient(90deg,#00e5ff,#f5c542);transition:width .3s linear}
.pdanger{background:#ff4757}
#timer{text-align:center;font-size:30px;font-weight:900;color:#00e5ff}
.red{color:#ff4757!important}
label{display:block;font-weight:700;font-size:14px;color:#f5c542;margin-top:8px}
input{width:100%;padding:12px;margin:4px 0 8px;background:#080c1a;border:1.5px solid #00e5ff55;border-radius:12px;font-size:16px;color:#fff}
input:focus{outline:none;border-color:#f5c542}
input:disabled{opacity:.55}
button{width:100%;padding:13px;border:0;border-radius:12px;background:linear-gradient(135deg,#f5c542,#d49b1a);color:#090c18;font-size:16px;font-weight:800;cursor:pointer;margin:6px 0}
button:disabled{background:#2c3554;color:#6c789e}
.ghost{background:#00e5ff22;color:#00e5ff;border:1px solid #00e5ff55}
.danger{background:#ff475722;color:#ff6b81;border:1px solid #ff475755}
.mini{width:auto;padding:4px 9px;font-size:12px;margin:2px;display:inline-block;border-radius:8px}
.row{display:flex;justify-content:space-between;align-items:center;padding:11px;margin:8px 0;background:#ffffff0a;border:1px solid #ffffff14;border-radius:14px;gap:8px}
.toprow{border-color:#f5c54277;background:#f5c54212}
.warn{background:#ff475733;color:#ff8793;padding:2px 7px;border-radius:8px;font-size:11px;font-weight:700;margin-right:4px}
.badge{background:#00e5ff22;color:#00e5ff;padding:2px 9px;border-radius:10px;font-size:12px;font-weight:700;display:inline-block;margin-top:4px}
.ans-tag{display:inline-block;background:#ffffff0f;padding:3px 7px;border-radius:8px;margin:2px;font-size:12px}
.my-score{background:#f5c5421a;border:1px solid #f5c54266;border-radius:16px;padding:14px;margin:12px 0;text-align:center}
.done-box{background:#2ed5731f;border:1px solid #2ed57366;border-radius:14px;padding:12px;margin:10px 0;text-align:center;color:#2ed573;font-weight:700}
h3{color:#f5c542;font-size:16px;margin:16px 0 8px;border-bottom:1px solid #f5c54233;padding-bottom:5px}
#cf{position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:99}
</style></head><body><canvas id="cf"></canvas><div class="card">
<div class="top"><h1>👑 غابة الحروف</h1><button class="snd" id="sb" onclick="togSnd()">🔊</button></div>
<div id="app">جاري التحميل…</div></div><script>
const HOST=${host ? "true" : "false"}, FIELDS=${JSON.stringify(FIELDS)}, LABELS=${JSON.stringify(LABELS)}, LETTERS=${JSON.stringify(ALL_LETTERS)};
let token=localStorage.getItem("lh_token")||"", hostKey=localStorage.getItem("lh_host")||"", muted=localStorage.getItem("lh_mute")==="1";
let state=null, lastRound=0, lastPhase="", lastTick=-1, rolling=false, rollChar="؟", ctx=null, lastStruct="", lastSentJson="";
const $=id=>document.getElementById(id), esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function tone(f,d,t="sine",v=.12,dl=0){
  if(muted)return;
  try{
    if(!ctx)ctx=new(window.AudioContext||window.webkitAudioContext)();
    if(ctx.state==="suspended")ctx.resume();
    const o=ctx.createOscillator(),g=ctx.createGain();
    o.type=t;o.frequency.setValueAtTime(f,ctx.currentTime+dl);
    g.gain.setValueAtTime(v,ctx.currentTime+dl);g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+dl+d);
    o.connect(g);g.connect(ctx.destination);o.start(ctx.currentTime+dl);o.stop(ctx.currentTime+dl+d);
  }catch(e){}
}
const sfxStart=()=>{tone(523,.12,"sine",.15,0);tone(659,.12,"sine",.15,.1);tone(784,.25,"triangle",.18,.2)};
const sfxWin=()=>[523,659,784,1046].forEach((f,i)=>tone(f,.22,"triangle",.16,i*.11));
function togSnd(){muted=!muted;localStorage.setItem("lh_mute",muted?"1":"0");$("sb").textContent=muted?"🔇":"🔊";if(!muted)sfxStart();}
$("sb").textContent=muted?"🔇":"🔊";
function confetti(){
  const c=$("cf"),x=c.getContext("2d");c.width=innerWidth;c.height=innerHeight;
  const cols=["#f5c542","#00e5ff","#ff4757","#2ed573","#fff"];
  const pts=Array.from({length:55},()=>({x:Math.random()*c.width,y:-20,r:5+Math.random()*5,vx:-2+Math.random()*4,vy:3+Math.random()*4,col:cols[Math.floor(Math.random()*5)]}));
  let fr=0;(function step(){x.clearRect(0,0,c.width,c.height);pts.forEach(p=>{p.x+=p.vx;p.y+=p.vy;x.fillStyle=p.col;x.fillRect(p.x,p.y,p.r,p.r)});if(++fr<90)requestAnimationFrame(step);else x.clearRect(0,0,c.width,c.height)})();
}
function rollAnim(fin){
  rolling=true;let n=0;
  const iv=setInterval(()=>{
    rollChar=LETTERS[Math.floor(Math.random()*LETTERS.length)];tone(520,.05,"triangle",.07);
    if($("lbox"))$("lbox").textContent=rollChar;
    if(++n>=12){clearInterval(iv);rolling=false;if($("lbox")){$("lbox").textContent=fin;$("lbox").classList.add("pop")}sfxStart();}
  },65);
}
async function api(p,b){
  const r=await fetch(p,{method:b?"POST":"GET",headers:{"Content-Type":"application/json","x-host-key":hostKey},body:b?JSON.stringify(b):undefined});
  return r.json();
}
async function refresh(){
  try{
    const next=await api("/api/state?token="+encodeURIComponent(token));
    if(!next||next.error)return;
    state=next;
    if(!HOST&&token&&!state.players.some(p=>p.id===localStorage.getItem("lh_id"))){token="";localStorage.removeItem("lh_token");localStorage.removeItem("lh_id");lastStruct="";}
    if(state.round!==lastRound&&state.phase==="writing"){lastRound=state.round;lastStruct="";lastSentJson="";rollAnim(state.letter);}
    if(state.phase==="revealed"&&lastPhase==="writing"){lastStruct="";sfxWin();confetti();}
    lastPhase=state.phase;render();
  }catch(e){}
}
document.addEventListener("visibilitychange",()=>{if(!HOST&&token)api("/api/presence",{token,away:document.hidden});});
function updateTimerOnly(){
  if(!state||state.phase!=="writing")return;
  const secs=state.endsAt?Math.max(0,Math.ceil((state.endsAt-Date.now())/1000)):state.durationSec;
  if(secs<=5&&secs>0&&secs!==lastTick){lastTick=secs;tone(880,.07,"square",.08);}
  const tEl=$("timer"),bEl=$("pbar");
  if(tEl){tEl.textContent=secs+" ث";tEl.className=secs<=5?"red":"";}
  if(bEl){const pct=Math.max(0,Math.min(100,(secs/state.durationSec)*100));bEl.style.width=pct+"%";bEl.className="pbar"+(secs<=5?" pdanger":"");}
}
function render(){
  if(!state)return;
  const secs=state.endsAt?Math.max(0,Math.ceil((state.endsAt-Date.now())/1000)):state.durationSec;
  const pct=state.phase==="writing"?Math.max(0,Math.min(100,(secs/state.durationSec)*100)):100;
  const letSh=rolling?rollChar:(state.letter||"؟");
  const myId=localStorage.getItem("lh_id"), me=state.players.find(p=>p.id===myId);
  const curS=!HOST&&token?(state.phase==="writing"?(me&&me.finished?"done_"+state.round:"write_"+state.round):"other"):"";
  if(!HOST&&token&&state.phase==="writing"&&lastStruct===curS){
    updateTimerOnly();
    const lEl=$("plist");if(lEl)lEl.innerHTML=renderPlayersList(false);
    return;
  }
  let h="";
  if(HOST){
    if(!hostKey){h='<label>🔐 كلمة سر المشرفة</label><input id="hk" type="password"><button onclick="saveHost()">دخول المراقبة 👑</button>';lastStruct="h_login";}
    else{
      h='<div class="meta">الجولة: <b>'+state.round+'</b> | الحروف: <b>'+state.usedCount+'/'+state.totalLetters+'</b></div><div id="lbox" class="lbox">'+esc(letSh)+'</div>';
      if(state.phase==="writing")h+='<div id="timer" class="'+(secs<=5?"red":"")+'">'+secs+' ث</div><div class="pwrap"><div id="pbar" class="pbar '+(secs<=5?"pdanger":"")+'" style="width:'+pct+'%"></div></div>';
      h+='<label>⏱️ وقت الجولة (ثانية)</label><input id="dur" type="number" value="'+state.durationSec+'" min="5" max="180">';
      h+='<button onclick="hostStart()" '+(state.players.length?"":"disabled")+'>ابدئي جولة جديدة 🎲</button>';
      if(state.phase==="writing")h+='<button class="ghost" onclick="hostReveal()">أنهي واكشفي الإجابات ⚡</button>';
      h+='<button class="danger" onclick="hostReset()">تصفير النقاط والحروف 🔄</button><h3>👀 مراقبة اللاعبين ('+state.players.length+')</h3>'+renderPlayersList(true);
      lastStruct="h_main";
    }
  }else if(!token){
    h='<p style="text-align:center">اللاعبون بالغرفة: <b style="color:#f5c542">'+state.players.length+'</b></p><label>✨ اسمك في اللعبة</label><input id="name" maxlength="25"><button onclick="join()">دخول المنافسة 🚀</button>';
    lastStruct="g_join";
  }else{
    const a=me&&me.answers?me.answers:{}, dis=state.phase!=="writing"||(me&&me.finished);
    h='<div class="meta">الجولة <b>'+state.round+'</b>'+(me&&me.totalScore!==null?' · مجموعك: <b style="color:#f5c542">'+me.totalScore+' نقطة</b>':'')+'</div><div id="lbox" class="lbox">'+esc(letSh)+'</div>';
    if(state.phase==="writing")h+='<div id="timer" class="'+(secs<=5?"red":"")+'">'+secs+' ث</div><div class="pwrap"><div id="pbar" class="pbar '+(secs<=5?"pdanger":"")+'" style="width:'+pct+'%"></div></div>';
    if(state.phase==="lobby")h+='<p style="text-align:center;color:#00e5ff">بانتظار المشرفة تبدأ الجولة ⏳</p>';
    if(state.phase==="writing"&&(me&&me.finished))h+='<div class="done-box">✅ تم اعتماد إنهاء إجاباتك بنجاح!<br><small style="color:#cbd5f5">ستظهر نقاطك فور انتهاء الوقت...</small></div>';
    if(state.phase==="revealed"&&me&&me.lastRoundScore)h+='<div class="my-score"><div style="color:#f5c542;font-weight:800;font-size:17px">🎉 انتهى الوقت!</div><div style="margin:6px 0">نقاطك في هذه الجولة: <b style="color:#2ed573;font-size:20px">+'+me.lastRoundScore.roundTotal+'</b></div><div>مجموعك الكلي: <b style="color:#00e5ff">'+me.totalScore+' نقطة</b></div></div>';
    h+=FIELDS.map(f=>{
      const pb=(state.phase==="revealed"&&me&&me.lastRoundScore)?' <span style="color:'+(me.lastRoundScore[f]>0?'#2ed573':'#ff4757')+'">('+(me.lastRoundScore[f]>0?'+'+me.lastRoundScore[f]:'0')+')</span>':"";
      return '<label>'+LABELS[f]+pb+'</label><input id="f_'+f+'" value="'+esc(a[f]||"")+'" '+(dis?"disabled":"")+' placeholder="اكتب كلمة عربية كاملة..." autocomplete="off">';
    }).join("");
    if(state.phase==="writing"&&!(me&&me.finished))h+='<button onclick="finish()">خلّصت ✅</button>';
    h+='<h3>👥 اللاعبون في الغرفة ('+state.players.length+')</h3><div id="plist">'+renderPlayersList(false)+'</div>';
    lastStruct=curS;
  }
  const ac=document.activeElement, kp=ac&&ac.id&&!ac.id.startsWith("f_")?{id:ac.id,value:ac.value}:null;
  $("app").innerHTML=h;
  document.querySelectorAll("input").forEach(el=>{el.addEventListener("paste",e=>e.preventDefault());el.addEventListener("drop",e=>e.preventDefault());if(el.id.startsWith("f_"))el.addEventListener("input",()=>{tone(420,.04,"sine",.04);saveAns();});});
  if(kp&&$(kp.id)){$(kp.id).value=kp.value;$(kp.id).focus();}
}
function renderPlayersList(forHost){
  if(forHost){
    return state.players.map((p,i)=>{
      const w=(p.away?'<span class="warn">⚠️ خارج الصفحة</span>':'')+(p.tabLeaves>0?'<span class="warn">غادر '+p.tabLeaves+'×</span>':'');
      const ans=p.answers?FIELDS.map(f=>{
        const val=esc(p.answers[f]||"—"), pts=p.lastRoundScore?p.lastRoundScore[f]:null;
        const pt=pts!==null?(pts>0?' <b style="color:#2ed573">+'+pts+'</b>':' <b style="color:#ff4757">0</b>'):"";
        return '<span class="ans-tag">'+LABELS[f].split(" ")[1]+': <b>'+val+'</b>'+pt+'</span>';
      }).join(" "):"";
      return '<div class="row '+(i===0&&p.totalScore>0?"toprow":"")+'"><div><b>'+(i===0&&p.totalScore>0?"👑 ":"")+(i+1)+'. '+esc(p.name)+'</b> '+(p.finished?"✅":"")+w+'<br>'+ans+'<br><span class="badge">المجموع: '+p.totalScore+'</span></div><div style="text-align:left"><span style="color:#f5c542;font-weight:700">'+p.filled+'/5</span><br><button class="danger mini" data-id="'+p.id+'" onclick="remP(this.dataset.id)">طرد</button></div></div>';
    }).join("")||"<p style='text-align:center;color:#8e9bc2'>بانتظار دخول اللاعبين ☁️</p>";
  }
  const myId=localStorage.getItem("lh_id");
  return state.players.map(p=>{
    const isMe=p.id===myId;
    return '<div class="row '+(isMe?"toprow":"")+'"><span><b>'+esc(p.name)+'</b>'+(isMe?' <small style="color:#f5c542">(أنت)</small>':'')+'</span><span>'+(p.finished?'✅ خلّص':'⏳ يكتب')+'</span></div>';
  }).join("");
}
let st;
function collectAnswers(){const a={};FIELDS.forEach(f=>a[f]=$("f_"+f)?.value||"");return a;}
function saveAns(){clearTimeout(st);st=setTimeout(()=>{const a=collectAnswers(),j=JSON.stringify(a);if(j!==lastSentJson){lastSentJson=j;api("/api/answers",{token,answers:a});}},450);}
function sendAnswersNow(){clearTimeout(st);const a=collectAnswers();lastSentJson=JSON.stringify(a);return api("/api/answers",{token,answers:a});}
async function join(){const r=await api("/api/join",{name:$("name").value});if(r.error)return alert(r.error);sfxStart();token=r.token;localStorage.setItem("lh_token",token);localStorage.setItem("lh_id",r.id);lastStruct="";refresh();}
async function finish(){await sendAnswersNow();await api("/api/finish",{token});sfxStart();lastStruct="";refresh();}
function saveHost(){hostKey=$("hk").value;localStorage.setItem("lh_host",hostKey);sfxStart();lastStruct="";refresh();}
async function hostStart(){await api("/api/host/start",{durationSec:Number($("dur").value)||30});lastStruct="";refresh();}
async function hostReveal(){await api("/api/host/reveal",{});lastStruct="";refresh();}
async function hostReset(){if(confirm("تصفير النقاط والحروف؟")){await api("/api/host/reset",{});lastStruct="";refresh();}}
async function remP(id){await api("/api/host/remove",{id});refresh();}
refresh();
const jitter=Math.floor(Math.random()*600);
setInterval(refresh,(HOST?1800:2400)+jitter);
setInterval(()=>{if(state&&state.phase==="writing"&&!rolling)updateTimerOnly();},500);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, page(false), "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/host") return send(res, 200, page(true), "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/api/state") {
      const p = playerByToken(url.searchParams.
