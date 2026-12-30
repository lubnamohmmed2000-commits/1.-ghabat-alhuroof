const http = require("http");
const crypto = require("crypto");
const page = require("./ui");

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  try {
    if (req.method === "GET" && url.pathname === "/") return send(res, 200, page(false, FIELDS, LABELS, ALL_LETTERS), "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/host") return send(res, 200, page(true, FIELDS, LABELS, ALL_LETTERS), "text/html; charset=utf-8");
    if (req.method === "GET" && url.pathname === "/api/state") {
      const p = playerByToken(url.searchParams.get("token"));
      return send(res, 200, publicState(isHost(req) ? "host" : p ? p.id : null));
    }
    if (req.method !== "POST") return send(res, 404, { error: "not found" });
    const body = await readJson(req);
    if (url.pathname === "/api/join") {
      const name = cleanText(body.name).slice(0, 25);
      if (!name) return send(res, 400, { error: "اكتب اسمك أول" });
      if ([...room.players.values()].some(p => p.name === name)) return send(res, 400, { error: "الاسم مستخدم" });
      if (room.players.size >= 40) return send(res, 400, { error: "الغرفة مليانة" });
      const p = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, answers: { human: "", animal: "", object: "", plant: "", country: "" }, finished: false, totalScore: 0, lastRoundScore: null, scoredThisRound: false, tabLeaves: 0, away: false };
      room.players.set(p.id, p);
      return send(res, 200, { id: p.id, token: p.token });
    }
    if (url.pathname === "/api/presence") {
      const p = playerByToken(body.token);
      if (p) { if (body.away && !p.away && room.phase === "writing") p.tabLeaves = (p.tabLeaves || 0) + 1; p.away = !!body.away; }
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/answers" || url.pathname === "/api/finish") {
      const p = playerByToken(body.token);
      if (!p) return send(res, 401, { error: "ادخل الغرفة أول" });
      maybeEnd();
      if (room.phase !== "writing") return send(res, 400, { error: "الجولة مو شغالة" });
      if (url.pathname === "/api/answers") for (const f of FIELDS) p.answers[f] = String(body.answers?.[f] || "").slice(0, 60);
      else p.finished = true;
      return send(res, 200, { ok: true });
    }
    if (url.pathname.startsWith("/api/host/")) {
      if (!isHost(req)) return send(res, 401, { error: "كلمة سر المشرفة غلط" });
      if (url.pathname === "/api/host/start") {
        let av = ALL_LETTERS.filter(l => !room.usedLetters.includes(l));
        if (!av.length) { room.usedLetters = []; av = ALL_LETTERS; }
        const ch = av[Math.floor(Math.random() * av.length)];
        room.letter = ch; room.usedLetters.push(ch);
        room.durationSec = Math.min(180, Math.max(5, Number(body.durationSec) || 30));
        room.phase = "writing"; room.round++; room.endsAt = now() + room.durationSec * 1000;
        for (const p of room.players.values()) { p.answers = { human: "", animal: "", object: "", plant: "", country: "" }; p.finished = false; p.scoredThisRound = false; p.lastRoundScore = null; p.tabLeaves = 0; }
      } else if (url.pathname === "/api/host/reveal") { applyRoundScores(); room.phase = "revealed"; room.endsAt = null; }
      else if (url.pathname === "/api/host/reset") {
        const keep = room.players; room = freshRoom(); room.players = keep;
        for (const p of room.players.values()) { p.answers = { human: "", animal: "", object: "", plant: "", country: "" }; p.finished = false; p.totalScore = 0; p.lastRoundScore = null; p.scoredThisRound = false; p.tabLeaves = 0; }
      } else if (url.pathname === "/api/host/remove") room.players.delete(body.id);
      else return send(res, 404, { error: "not found" });
      return send(res, 200, publicState("host"));
    }
    return send(res, 404, { error: "not found" });
  } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
});
server.listen(PORT, () => console.log("غابة الحروف شغالة على " + PORT));
