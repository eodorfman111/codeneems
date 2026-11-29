// Codenames frontend. Plain JavaScript, no build step.
// Three devices: red codemaster, blue codemaster, and the shared board.
// The server owns the game. This file draws whatever state the server sends and posts actions back.

const $app = document.getElementById("app");
const $toast = document.getElementById("toast");
const $fx = document.getElementById("fx");

const POLL_MS = 1500;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let session = load("cn-session");        // { code, playerId }
let S = null;                            // latest state from the server
let draft = { word: "", number: "1" };   // clue form, kept across re-renders
let bombActive = false;                  // explosion animation running
let overDismissed = false;               // player closed the game over box to look at the board
let busy = false;
let homeBusy = false;
let homeMsg = "";
let polling = false;
const savedName = (load("cn-profile") || {}).name || "";
const roomParam = new URLSearchParams(location.search).get("room") || "";
const home = {
  step: "home", // home | create | join
  name: savedName,
  team: "red",
  code: roomParam.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4)
};

function load(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function save(k, v) { localStorage.setItem(k, JSON.stringify(v)); }

// ---------- network ----------

async function api(path, method = "GET", body) {
  const res = await fetch(path, {
    method,
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || "Request failed."); e.status = res.status; throw e; }
  return data;
}

function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add("show");
  clearTimeout(toast.t);
  toast.t = setTimeout(() => $toast.classList.remove("show"), 3200);
}

async function act(body) {
  if (busy) return;
  busy = true;
  try {
    const data = await api("/api/action", "POST", { code: session.code, player: session.playerId, ...body });
    if (body.type === "leave") return leaveLocal();
    applyState(data.state);
  } catch (e) {
    toast(e.message);
    if (e.status === 404 || e.status === 403) leaveLocal("That room is gone.");
  } finally { busy = false; }
}

function leaveLocal(msg = "") {
  session = null; S = null; homeMsg = msg;
  home.step = "home";
  localStorage.removeItem("cn-session");
  render();
}

function applyState(next) {
  if (!next) return;
  const prev = S;
  if (prev && next.version < prev.version) return; // stale response
  const newlyOver = prev && prev.phase !== "over" && next.phase === "over";
  if (next.phase !== "over") overDismissed = false;
  S = next;
  if (newlyOver && next.winBy === "assassin") playBomb();
  render();
}

async function poll() {
  if (!session || polling) return;
  polling = true;
  try {
    const since = S ? S.version : 0;
    const data = await api(`/api/state?code=${session.code}&player=${session.playerId}&since=${since}`);
    if (!data.unchanged && !busy) applyState(data.state);
  } catch (e) {
    if (e.status === 404 || e.status === 403) leaveLocal("That room has ended.");
  } finally { polling = false; }
}
function schedule() { poll().finally(() => setTimeout(schedule, POLL_MS)); }
document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

// ---------- bomb ----------

function playBomb() {
  bombActive = true;
  let sparks = "";
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + Math.random() * 0.3;
    const d = 140 + Math.random() * 220;
    sparks += `<i class="spark" style="--dx:${Math.cos(a) * d}px;--dy:${Math.sin(a) * d}px;background:${["#fbbf24", "#f97316", "#ef4444", "#fff"][i % 4]}"></i>`;
  }
  $fx.innerHTML = `<div class="dark"></div><div class="bomb">💣</div><div class="flash"></div>
    <div class="ring"></div><div class="ring r2"></div><div class="ring r3"></div>
    <div class="boom">💥</div>${sparks}<div class="caption">BOOM!</div>`;
  $fx.className = "";
  void $fx.offsetWidth; // restart animation
  $fx.className = "on";
  document.body.classList.add("shake");
  try { navigator.vibrate && navigator.vibrate([80, 60, 400]); } catch {}
  setTimeout(boomSound, 900);
  setTimeout(() => {
    bombActive = false;
    $fx.className = ""; $fx.innerHTML = "";
    document.body.classList.remove("shake");
    render();
  }, 3400);
}

function boomSound() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const len = ctx.sampleRate * 1.4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const filter = ctx.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 500;
    src.connect(filter).connect(ctx.destination); src.start();
  } catch {}
}

// ---------- rendering ----------

function render() {
  const focus = document.activeElement;
  const wasClue = focus && focus.id === "clue-word";
  document.body.classList.remove("turn-red", "turn-blue", "board-screen");
  if (!session) $app.innerHTML = homeView();
  else if (!S) $app.innerHTML = `<div class="notice" style="padding-top:40vh">Loading…</div>`;
  else if (S.phase === "lobby") $app.innerHTML = lobbyView();
  else {
    const isBoard = S.you && S.you.role === "board";
    document.body.classList.toggle("board-screen", isBoard);
    const glow = S.phase === "over" ? S.winner : S.turn;
    if (glow) document.body.classList.add("turn-" + glow);
    $app.innerHTML = isBoard ? boardView() : codemasterView();
  }
  if (wasClue) { const el = document.getElementById("clue-word"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
}

function seg(name, options, selected) {
  return `<div class="seg">${options.map(([v, label, cls]) =>
    `<label class="${cls || ""}"><input type="radio" name="${name}" value="${v}" ${v === selected ? "checked" : ""}><span>${label}</span></label>`).join("")}</div>`;
}

function nameField() {
  return `<label class="field">Name (optional)</label>
    <input type="text" id="name" maxlength="16" autocomplete="off" placeholder="Name" value="${esc(home.name)}">`;
}

function homeView() {
  const err = `<div class="error" id="home-error">${esc(homeMsg)}</div>`;
  if (home.step === "create") {
    return `
    <div class="title"><h1><span class="r">Code</span><span class="b">names</span></h1><p>You will be that team's codemaster.</p></div>
    <div class="card-panel">
      <h3>Create a room</h3>
      ${nameField()}
      <label class="field">Your team</label>
      ${seg("team", [["red", "Red", "red"], ["blue", "Blue", "blue"]], home.team === "blue" ? "blue" : "red")}
      <div class="stack" style="margin-top:14px">
        <button class="btn green" data-act="create-go">Create room</button>
        <button class="btn ghost" data-act="home-back">Back</button>
      </div>
      ${err}
    </div>`;
  }
  if (home.step === "join") {
    return `
    <div class="title"><h1><span class="r">Code</span><span class="b">names</span></h1><p>Enter the code from the codemaster who created the room.</p></div>
    <div class="card-panel">
      <h3>Join a room</h3>
      ${nameField()}
      <label class="field">Room code</label>
      <input type="text" id="code" class="code-input" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="CODE" value="${esc(home.code)}">
      <div class="stack" style="margin-top:14px">
        <button class="btn primary" data-act="join-spy">Join as codemaster</button>
        <p class="muted" style="text-align:center;font-size:.9rem">You become the codemaster for the other color.</p>
        <button class="btn" data-act="join-board">I'm the board</button>
        <button class="btn ghost" data-act="home-back">Back</button>
      </div>
      ${err}
    </div>`;
  }
  return `
  <div class="title"><h1><span class="r">Code</span><span class="b">names</span></h1><p>Two codemasters and one shared board.</p></div>
  <div class="card-panel">
    ${nameField()}
    <div class="stack" style="margin-top:16px">
      <button class="btn green" data-act="goto-create">Create room</button>
      <button class="btn primary" data-act="goto-join">Join room</button>
    </div>
    ${err}
  </div>`;
}

function seatRow(team) {
  const p = S.players.find((x) => x.role === "spymaster" && x.team === team);
  const body = p
    ? `<div class="person ${p.you ? "you" : ""}"><span>${esc(p.name)}</span><span class="tag">Codemaster</span></div>`
    : `<div class="muted">Waiting</div>`;
  return `<div class="team ${team}"><h3>${cap(team)}</h3>${body}</div>`;
}

function lobbyView() {
  const board = S.players.find((p) => p.role === "board");
  const ready = ["red", "blue"].every((team) => S.players.some((p) => p.role === "spymaster" && p.team === team)) && !!board;
  const missing = [];
  if (!S.players.some((p) => p.role === "spymaster" && p.team === "red")) missing.push("the red codemaster");
  if (!S.players.some((p) => p.role === "spymaster" && p.team === "blue")) missing.push("the blue codemaster");
  if (!board) missing.push("the board");
  const link = `${location.origin}${location.pathname}?room=${S.code}`;
  const boardRow = board
    ? `<div class="person ${board.you ? "you" : ""}"><span>${esc(board.name)}</span><span class="tag">Board</span></div>`
    : `<div class="muted">Waiting</div>`;
  return `
  <div class="card-panel roomcode">
    <div class="muted">Room code</div>
    <div class="big">${esc(S.code)}</div>
    <p class="muted">Share this code. You need both codemasters and the board.</p>
    <div style="height:10px"></div>
    <button class="btn small ghost" data-act="invite" data-link="${esc(link)}">Copy invite link</button>
  </div>
  <div class="teams">
    ${seatRow("red")}
    ${seatRow("blue")}
  </div>
  <div class="card-panel board-seat" style="margin-top:10px"><h3>Board</h3>${boardRow}</div>
  <p class="muted" style="text-align:center;margin:12px 0">${ready ? "Everyone is here. Anyone can start." : `Waiting for ${esc(missing.join(" and "))}.`}</p>
  <button class="btn green" data-act="start" ${ready ? "" : "disabled"}>Start</button>
  <div style="height:10px"></div>
  <button class="btn ghost" data-act="leave">Leave room</button>`;
}

function bannerHtml() {
  const over = S.phase === "over";
  const me = S.you;
  const isBoard = me && me.role === "board";
  const myClue = me && me.role === "spymaster" && me.team === S.turn && S.phase === "clue";
  let big, sub;
  if (over) {
    big = `${cap(S.winner)} team wins!`;
    sub = esc(S.winReason || "");
  } else if (S.phase === "clue") {
    big = `${cap(S.turn)} team's turn`;
    sub = myClue ? "Give your team a one-word clue" : `Waiting for the ${cap(S.turn)} codemaster`;
  } else {
    const n = S.guessesLeft;
    big = `${cap(S.turn)} team's turn`;
    sub = isBoard
      ? `Tap cards to guess · ${n} guess${n === 1 ? "" : "es"} left`
      : `Guessing on the board · ${n} left`;
  }
  return `<div class="banner"><div class="big">${big}</div><div class="sub">${sub}</div></div>`;
}

function scoreHtml() {
  const over = S.phase === "over";
  return `<div class="score">
    <div class="red ${!over && S.turn === "red" ? "active" : ""}"><b>${S.remaining.red}</b><small>Red left</small></div>
    <div class="blue ${!over && S.turn === "blue" ? "active" : ""}"><b>${S.remaining.blue}</b><small>Blue left</small></div></div>`;
}

function clueHtml(canClue) {
  if (S.phase === "guess" && S.clue) {
    return `<div class="cluebox"><span class="word">${esc(S.clue.word)}</span><span class="num">${S.clue.number}</span></div>`;
  }
  if (!canClue) return "";
  return `<div class="clueform">
    <input type="text" id="clue-word" maxlength="24" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="One-word clue" value="${esc(draft.word)}">
    <select id="clue-num" aria-label="Number">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option ${String(n) === String(draft.number) ? "selected" : ""}>${n}</option>`).join("")}</select>
    <button class="btn primary" data-act="clue">Send clue</button></div>`;
}

function cardsHtml(canGuess) {
  const cards = S.board.map((c, i) => {
    let cls = "card";
    const n = c.word.length;
    if (n >= 12) cls += " l12"; else if (n >= 10) cls += " l10"; else if (n >= 8) cls += " l8";
    if (c.revealed) cls += ` rev rev-${c.color}`;
    else if (c.color) cls += ` key-${c.color}`;
    if (canGuess && !c.revealed) cls += " tap";
    return `<div class="${cls}" data-card="${i}"><span>${esc(c.word)}</span></div>`;
  }).join("");
  return `<div class="board">${cards}</div>`;
}

function logHtml() {
  return `<details class="log"><summary>Game log</summary><ol>${S.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ol></details>`;
}

function footerHtml() {
  const me = S.you;
  const who = !me ? "" : me.role === "board" ? "Board" : `${cap(me.team)} codemaster`;
  return `<div class="footer"><span>Room ${esc(S.code)}${who ? ` · ${esc(who)}` : ""}</span>
    <span><button class="btn small" data-act="newgame">New game</button> <button class="btn small" data-act="leave">Leave</button></span></div>`;
}

function overModal() {
  if (S.phase !== "over" || bombActive || overDismissed) return "";
  const assassin = S.winBy === "assassin";
  return `<div class="modal"><div class="box">
    <div style="font-size:3rem">${assassin ? "💥" : "🏆"}</div>
    <h2 class="${esc(S.winner)}">${cap(S.winner)} wins!</h2>
    <p>${esc(S.winReason || "")}</p>
    <div class="stack">
      <button class="btn green" data-act="newgame-now">New game</button>
      <button class="btn ghost" data-act="lobby">Back to lobby</button>
      <button class="btn ghost" data-act="dismiss">View the board</button>
    </div></div></div>`;
}

function codemasterView() {
  const me = S.you;
  const canClue = S.phase === "clue" && me && me.role === "spymaster" && me.team === S.turn;
  return `${bannerHtml()}${scoreHtml()}${clueHtml(canClue)}${cardsHtml(false)}${logHtml()}${footerHtml()}${overModal()}`;
}

function boardView() {
  const guessing = S.phase === "guess";
  const hint = guessing && S.guessesMade < 1
    ? `<div class="notice">Guess at least once, then you can save the rest of your guesses.</div>` : "";
  const end = guessing
    ? `<div class="actions"><button class="btn end" data-act="endturn" ${S.guessesMade < 1 ? "disabled" : ""}>Save / End turn</button></div>` : "";
  return `${bannerHtml()}${scoreHtml()}${clueHtml(false)}${cardsHtml(guessing)}${hint}${end}${logHtml()}${footerHtml()}${overModal()}`;
}

// ---------- events ----------

function readHomeFields() {
  const name = document.getElementById("name");
  if (name) home.name = name.value;
  const code = document.getElementById("code");
  if (code) home.code = code.value;
  const team = document.querySelector("input[name=team]:checked");
  if (team) home.team = team.value;
}

function goHome(step) {
  readHomeFields();
  home.step = step;
  homeMsg = "";
  render();
}

document.addEventListener("input", (e) => {
  if (e.target.id === "clue-word") draft.word = e.target.value;
  if (e.target.id === "clue-num") draft.number = e.target.value;
  if (e.target.id === "name") home.name = e.target.value;
  if (e.target.id === "code") home.code = e.target.value;
});
document.addEventListener("change", (e) => {
  if (e.target.id === "clue-num") draft.number = e.target.value;
  if (e.target.name === "team") home.team = e.target.value;
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "clue-word") submitClue();
  if (e.key === "Enter" && (e.target.id === "code" || (e.target.id === "name" && home.step === "join"))) doJoin(false);
});

function submitClue() {
  const word = draft.word.trim();
  act({ type: "clue", word, number: Number(draft.number) }).then(() => { if (S && S.phase === "guess") draft.word = ""; });
}

function startSession(data) {
  session = { code: data.code, playerId: data.playerId };
  save("cn-session", session);
  save("cn-profile", { name: home.name });
  S = data.state;
  overDismissed = false;
  homeMsg = "";
  history.replaceState(null, "", location.pathname);
  render();
}

async function createRoom() {
  if (homeBusy) return;
  readHomeFields();
  const err = document.getElementById("home-error");
  if (err) err.textContent = "";
  homeBusy = true;
  try {
    const data = await api("/api/create", "POST", { name: home.name.trim(), team: home.team === "blue" ? "blue" : "red" });
    startSession(data);
  } catch (e) {
    homeMsg = e.message;
    if (err) err.textContent = e.message;
  } finally { homeBusy = false; }
}

async function doJoin(asBoard) {
  if (homeBusy) return;
  readHomeFields();
  const err = document.getElementById("home-error");
  const code = home.code.toUpperCase().replace(/[^A-Z]/g, "");
  if (code.length !== 4) {
    const msg = "Enter the 4 letter room code.";
    homeMsg = msg;
    if (err) err.textContent = msg;
    return;
  }
  if (err) err.textContent = "";
  homeBusy = true;
  try {
    const data = await api("/api/join", "POST", {
      name: home.name.trim(),
      code,
      role: asBoard ? "board" : "spymaster"
    });
    startSession(data);
  } catch (e) {
    homeMsg = e.message;
    if (err) err.textContent = e.message;
  } finally { homeBusy = false; }
}

document.addEventListener("click", async (e) => {
  const cardEl = e.target.closest("[data-card]");
  if (cardEl) {
    if (S && S.phase === "guess" && cardEl.classList.contains("tap")) act({ type: "guess", index: Number(cardEl.dataset.card) });
    return;
  }
  const el = e.target.closest("[data-act]");
  if (!el || el.disabled) return;
  const a = el.dataset.act;
  if (a === "goto-create") return goHome("create");
  if (a === "goto-join") return goHome("join");
  if (a === "home-back") return goHome("home");
  if (a === "create-go") return createRoom();
  if (a === "join-spy") return doJoin(false);
  if (a === "join-board") return doJoin(true);
  if (a === "start") return act({ type: "start" });
  if (a === "clue") return submitClue();
  if (a === "endturn") return act({ type: "endTurn" });
  if (a === "lobby") return act({ type: "lobby" });
  if (a === "newgame-now") return act({ type: "start", force: true });
  if (a === "newgame") { if (S.phase === "over" || confirm("Start a new game? The current board will be thrown away.")) act({ type: "start", force: true }); return; }
  if (a === "dismiss") { overDismissed = true; return render(); }
  if (a === "leave") { if (confirm("Leave this room?")) act({ type: "leave" }); return; }
  if (a === "invite") {
    const link = el.dataset.link;
    try {
      if (navigator.share) await navigator.share({ title: "Codenames", text: `Join my Codenames room ${S.code}`, url: link });
      else { await navigator.clipboard.writeText(link); toast("Link copied"); }
    } catch {}
  }
});

// ---------- start ----------
render();
if (session) { S = null; poll().then(() => render()); }
schedule();
