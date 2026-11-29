// Codenames frontend. Plain JavaScript, no build step.
// The server owns the game. This file draws whatever state the server sends and posts actions back.

const $app = document.getElementById("app");
const $toast = document.getElementById("toast");
const $fx = document.getElementById("fx");

const POLL_MS = 1500;
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let session = load("cn-session");        // { code, playerId }
let S = null;                            // latest state from the server
let keyShown = null;                     // null = use default for role
let draft = { word: "", number: "1" };   // clue form, kept across re-renders
let bombActive = false;                  // explosion animation running
let overDismissed = false;               // player closed the game over box to look at the board
let busy = false;
let homeMsg = "";
let polling = false;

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
    const glow = !isBoard && (S.phase === "over" ? S.winner : S.turn);
    if (glow) document.body.classList.add("turn-" + glow);
    $app.innerHTML = isBoard ? boardView() : gameView();
  }
  if (!session) syncHomeFields();
  if (wasClue) { const el = document.getElementById("clue-word"); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
}

function seg(name, options, selected) {
  return `<div class="seg">${options.map(([v, label, cls]) =>
    `<label class="${cls || ""}"><input type="radio" name="${name}" value="${v}" ${v === selected ? "checked" : ""}><span>${label}</span></label>`).join("")}</div>`;
}

function homeView() {
  const params = new URLSearchParams(location.search);
  const code = (params.get("room") || "").toUpperCase().slice(0, 4);
  const saved = load("cn-profile") || { name: "", team: "red", role: "operative", noBoard: false };
  const seat = saved.seat || saved.team || "red";
  return `
  <div class="title"><h1><span class="r">Code</span><span class="b">names</span></h1><p>Pass the phone or play on everyone's own phone.</p></div>

  <div class="card-panel">
    <button class="btn primary" data-act="solo">Play on one phone</button>
    <p class="muted" style="margin-top:8px;font-size:.9rem">Everyone shares this screen. One phone runs both teams. Spymasters peek at the key, then hide it again.</p>
  </div>

  <div class="card-panel">
    <h3>Create or join a room</h3>
    <label class="field">Your name</label>
    <input type="text" id="name" maxlength="16" autocomplete="off" placeholder="Name" value="${esc(saved.name)}">
    <label class="field">You are</label>
    ${seg("seat", [["red", "Red", "red"], ["blue", "Blue", "blue"], ["board", "Board"]], seat === "board" ? "board" : seat)}
    <div id="team-role-fields">
      <label class="field">On that team you are</label>
      ${seg("role", [["operative", "Operative"], ["spymaster", "Spymaster"]], saved.role === "spymaster" ? "spymaster" : "operative")}
    </div>
    <p id="board-hint" class="muted hidden" style="margin-top:10px;font-size:.9rem">This device becomes the shared board, usually an iPad on the table. It shows only the words and revealed colors, with no team glow, no turn banner, and no spymaster controls.</p>
    <label class="toggle" id="no-board-row" style="margin-top:12px"><input type="checkbox" id="no-board" ${saved.noBoard ? "checked" : ""}>
      <span>No shared board<small>No iPad in the middle. Everyone, including operatives and spymasters, plays on their own phone.</small></span></label>
    <div style="height:14px"></div>
    <button class="btn green" data-act="create">Create a room</button>
    <div class="divider">or join one</div>
    <input type="text" id="code" class="code-input" maxlength="4" autocomplete="off" autocapitalize="characters" placeholder="CODE" value="${esc(code)}">
    <div style="height:10px"></div>
    <button class="btn primary" data-act="join">Join room</button>
    <div class="error" id="home-error">${esc(homeMsg)}</div>
  </div>`;
}

function syncHomeFields() {
  const seat = (document.querySelector("input[name=seat]:checked") || {}).value;
  const isBoard = seat === "board";
  const role = document.getElementById("team-role-fields");
  const hint = document.getElementById("board-hint");
  const row = document.getElementById("no-board-row");
  const box = document.getElementById("no-board");
  if (role) role.classList.toggle("hidden", isBoard);
  if (hint) hint.classList.toggle("hidden", !isBoard);
  if (isBoard && box) { box.checked = false; }
  if (row) row.classList.toggle("hidden", isBoard);
}

function seatsView() {
  const people = (team) => S.players.filter((p) => p.team === team)
    .sort((a, b) => (a.role === "spymaster" ? -1 : 1) - (b.role === "spymaster" ? -1 : 1))
    .map((p) => `<div class="person ${p.you ? "you" : ""}"><span>${esc(p.name)}</span><span class="tag">${p.role === "spymaster" ? "Spymaster" : "Operative"}</span></div>`).join("")
    || `<div class="muted">Nobody yet</div>`;
  const board = S.players.filter((p) => p.role === "board");
  const boardRow = S.settings.noBoard
    ? `<div class="card-panel" style="margin-top:10px"><strong>No shared board.</strong> <span class="muted">Everyone plays on their own phone.</span></div>`
    : `<div class="card-panel board-seat" style="margin-top:10px"><h3>Shared board</h3>${
        board.length
          ? board.map((p) => `<div class="person ${p.you ? "you" : ""}"><span>${esc(p.name)}</span><span class="tag">Board</span></div>`).join("")
          : `<div class="muted">No iPad yet. Someone can join as Board, or pick that seat below.</div>`
      }</div>`;
  return `<div class="teams">
    <div class="team red"><h3>Red</h3>${people("red")}</div>
    <div class="team blue"><h3>Blue</h3>${people("blue")}</div></div>
    ${boardRow}`;
}

function lobbyView() {
  const me = S.you;
  const taken = (team) => S.players.some((p) => p.team === team && p.role === "spymaster" && !p.you);
  const seat = (team, role) => {
    const on = me.team === team && me.role === role;
    const dis = role === "spymaster" && taken(team);
    return `<button class="seat ${team} ${on ? "on" : ""}" data-act="seat" data-team="${team}" data-role="${role}" ${dis ? "disabled" : ""}>${cap(team)} ${role}</button>`;
  };
  const link = `${location.origin}${location.pathname}?room=${S.code}`;
  return `
  <div class="card-panel roomcode">
    <div class="muted">Room code</div>
    <div class="big">${S.code}</div>
    <p class="muted">Friends open this site and enter the code.</p>
    <div style="height:10px"></div>
    <button class="btn small ghost" data-act="invite" data-link="${esc(link)}">Copy invite link</button>
  </div>
  ${seatsView()}
  <div class="card-panel" style="margin-top:14px">
    <h3 style="margin-bottom:10px">Your seat</h3>
    <div class="seatgrid">${seat("red", "spymaster")}${seat("blue", "spymaster")}${seat("red", "operative")}${seat("blue", "operative")}</div>
    ${S.settings.noBoard ? "" : `<div style="margin-top:8px"><button class="seat board ${me.role === "board" ? "on" : ""}" data-act="seat" data-team="" data-role="board" ${S.players.some((p) => p.role === "board" && !p.you) ? "disabled" : ""}>Shared board (iPad)</button></div>`}
    <p class="muted" style="margin-top:8px;font-size:.88rem">Each team needs one spymaster and at least one operative.${S.settings.noBoard ? " There is no shared board in this room." : " The shared board is optional and shows a neutral table view."}</p>
  </div>
  <div class="card-panel">
    <h3>Room rules</h3>
    <label class="toggle"><input type="checkbox" data-setting="operativesSeeOwnWords" ${S.settings.operativesSeeOwnWords ? "checked" : ""}>
      <span>Operatives see their own team's words<small>Easy mode. Off is classic Codenames: operatives see no colors until a card is revealed.</small></span></label>
    <label class="toggle"><input type="checkbox" data-setting="strictClues" ${S.settings.strictClues ? "checked" : ""}>
      <span>Strict clues<small>Block clues that contain or sit inside a board word.</small></span></label>
    <label class="toggle"><input type="checkbox" data-setting="noBoard" ${S.settings.noBoard ? "checked" : ""}>
      <span>No shared board<small>Everyone plays on their own phone. Turn this off if you want a table iPad to join as Board.</small></span></label>
  </div>
  <button class="btn green" data-act="start">Start game</button>
  <div style="height:10px"></div>
  <button class="btn ghost" data-act="leave">Leave room</button>`;
}

function boardView() {
  const over = S.phase === "over";
  const waiting = S.phase === "clue";
  const status = over
    ? `${cap(S.winner)} team wins. ${esc(S.winReason || "")}`
    : waiting
      ? "Waiting for a clue"
      : S.clue
        ? ""
        : "Guessing";
  const clue = (S.phase === "guess" && S.clue)
    ? `<div class="cluebox quiet"><span class="word">${esc(S.clue.word)}</span><span class="num">${S.clue.number}</span></div>`
    : status ? `<div class="notice" style="padding:10px 0 14px">${status}</div>` : "";
  const score = `<div class="score quiet">
    <div class="red"><b>${S.remaining.red}</b><small>Red left</small></div>
    <div class="blue"><b>${S.remaining.blue}</b><small>Blue left</small></div></div>`;
  const cards = S.board.map((c, i) => {
    let cls = "card";
    const n = c.word.length;
    if (n >= 12) cls += " l12"; else if (n >= 10) cls += " l10"; else if (n >= 8) cls += " l8";
    if (c.revealed) cls += ` rev rev-${c.color}`;
    else if (over && c.color) cls += ` key-${c.color}`;
    return `<div class="${cls}" data-card="${i}"><span>${esc(c.word)}</span></div>`;
  }).join("");
  const log = `<details class="log"><summary>Game log</summary><ol>${S.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ol></details>`;
  const footer = `<div class="footer"><span>Room ${S.code} · shared board</span>
    <span><button class="btn small" data-act="newgame">New game</button> <button class="btn small" data-act="leave">Leave</button></span></div>`;
  let modal = "";
  if (over && !bombActive && !overDismissed) {
    const assassin = S.winBy === "assassin";
    modal = `<div class="modal"><div class="box">
      <div style="font-size:3rem">${assassin ? "💥" : "🏆"}</div>
      <h2 class="${S.winner}">${cap(S.winner)} wins!</h2>
      <p>${esc(S.winReason || "")}</p>
      <div class="stack">
        <button class="btn green" data-act="newgame-now">New game</button>
        <button class="btn ghost" data-act="lobby">Back to lobby</button>
        <button class="btn ghost" data-act="dismiss">View the board</button>
      </div></div></div>`;
  }
  return `<div class="board-head"><div class="muted">Codenames · ${S.code}</div></div>${score}${clue}<div class="board">${cards}</div>${log}${footer}${modal}`;
}

function isActor(kind) {
  // kind: "spy" (can give clue) or "op" (can guess / end turn) for the current turn
  const me = S.you;
  if (!me) return false;
  if (S.settings.singleDevice) return true;
  return me.team === S.turn && me.role === (kind === "spy" ? "spymaster" : "operative");
}

function gameView() {
  const solo = S.settings.singleDevice;
  const me = S.you;
  const over = S.phase === "over";
  const canSeeKey = solo || me.role === "spymaster";
  const showKey = canSeeKey && (keyShown === null ? !solo : keyShown);
  const canGuess = S.phase === "guess" && isActor("op");
  const canClue = S.phase === "clue" && isActor("spy");

  // banner
  let big, sub;
  if (over) {
    big = `${cap(S.winner)} team wins!`;
    sub = esc(S.winReason || "");
  } else {
    big = `${cap(S.turn)} team's turn`;
    if (S.phase === "clue") {
      sub = canClue ? (solo ? "Spymaster: look at the key, then give a clue" : "Give your team a clue")
        : `Waiting for the ${S.turn} spymaster's clue`;
    } else {
      const n = S.guessesLeft;
      sub = canGuess ? `Tap cards to guess · ${n} guess${n === 1 ? "" : "es"} left`
        : `${cap(S.turn)} operatives are guessing · ${n} left`;
    }
  }
  const banner = `<div class="banner ${over || S.turn ? "" : "neutral"}"><div class="big">${big}</div><div class="sub">${sub}</div></div>`;

  const score = `<div class="score">
    <div class="red ${!over && S.turn === "red" ? "active" : ""}"><b>${S.remaining.red}</b><small>Red left</small></div>
    <div class="blue ${!over && S.turn === "blue" ? "active" : ""}"><b>${S.remaining.blue}</b><small>Blue left</small></div></div>`;

  let clue = "";
  if (S.phase === "guess" && S.clue) {
    clue = `<div class="cluebox"><span class="word">${esc(S.clue.word)}</span><span class="num">${S.clue.number}</span></div>`;
  } else if (canClue) {
    clue = `<div class="clueform">
      <input type="text" id="clue-word" maxlength="24" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="One-word clue" value="${esc(draft.word)}">
      <select id="clue-num" aria-label="Number">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<option ${String(n) === draft.number ? "selected" : ""}>${n}</option>`).join("")}</select>
      <button class="btn primary" data-act="clue">Send clue</button></div>`;
  }

  // board
  const cards = S.board.map((c, i) => {
    let cls = "card";
    const n = c.word.length;
    if (n >= 12) cls += " l12"; else if (n >= 10) cls += " l10"; else if (n >= 8) cls += " l8";
    if (c.revealed) cls += ` rev rev-${c.color}`;
    else if (over && c.color) cls += ` key-${c.color}`;
    else if (c.color && (showKey || !canSeeKey)) cls += ` key-${c.color}`; // spymaster key, or "see own words" setting
    if (canGuess && !c.revealed) cls += " tap";
    return `<div class="${cls}" data-card="${i}"><span>${esc(c.word)}</span></div>`;
  }).join("");

  // buttons
  let actions = "";
  if (canGuess) {
    actions += `<button class="btn end" data-act="endturn" ${S.guessesMade < 1 ? "disabled" : ""}>Save / End turn</button>`;
  }
  if (canSeeKey && !over) {
    actions += `<button class="btn ghost" data-act="key">${showKey ? "🙈 Hide key" : "🔑 Show key (spymaster only)"}</button>`;
  }
  const hint = canGuess && S.guessesMade < 1 ? `<div class="notice">Guess at least once, then you can save the rest of your guesses.</div>` : "";

  const log = `<details class="log"><summary>Game log</summary><ol>${S.log.map((l) => `<li>${esc(l)}</li>`).join("")}</ol></details>`;

  const footer = `<div class="footer"><span>Room ${S.code}${solo ? " · one phone" : S.settings.noBoard ? ` · ${esc(me.name)} · no board` : ` · ${esc(me.name)}`}</span>
    <span><button class="btn small" data-act="newgame">New game</button> <button class="btn small" data-act="leave">Leave</button></span></div>`;

  let modal = "";
  if (over && !bombActive && !overDismissed) {
    const assassin = S.winBy === "assassin";
    modal = `<div class="modal"><div class="box">
      <div style="font-size:3rem">${assassin ? "💥" : "🏆"}</div>
      <h2 class="${S.winner}">${cap(S.winner)} wins!</h2>
      <p>${esc(S.winReason || "")}</p>
      <div class="stack">
        <button class="btn green" data-act="newgame-now">New game</button>
        ${solo ? "" : `<button class="btn ghost" data-act="lobby">Back to lobby</button>`}
        <button class="btn ghost" data-act="dismiss">View the board</button>
      </div></div></div>`;
  }

  return `${banner}${score}${clue}<div class="board">${cards}</div>${hint}<div class="actions">${actions}</div>${log}${footer}${modal}`;
}

// ---------- events ----------

document.addEventListener("input", (e) => {
  if (e.target.id === "clue-word") draft.word = e.target.value;
  if (e.target.id === "clue-num") draft.number = e.target.value;
});
document.addEventListener("change", (e) => {
  if (e.target.id === "clue-num") draft.number = e.target.value;
  if (e.target.name === "seat" || e.target.id === "no-board") syncHomeFields();
  const setting = e.target.dataset && e.target.dataset.setting;
  if (setting) act({ type: "settings", settings: { [setting]: e.target.checked } });
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && e.target.id === "clue-word") submitClue();
  if (e.key === "Enter" && e.target.id === "code") doHome("join");
});

function submitClue() {
  const word = draft.word.trim();
  act({ type: "clue", word, number: Number(draft.number) }).then(() => { if (S && S.phase === "guess") draft.word = ""; });
}

async function doHome(kind) {
  const val = (n) => (document.querySelector(`input[name=${n}]:checked`) || {}).value;
  const seat = val("seat") || "red";
  const noBoard = !!(document.getElementById("no-board") && document.getElementById("no-board").checked);
  const name = document.getElementById("name").value.trim() || (seat === "board" ? "Board" : "");
  const err = document.getElementById("home-error");
  err.textContent = "";
  if (!name) { err.textContent = "Enter your name first."; return; }
  if (seat === "board" && noBoard) { err.textContent = "A no-board room has no shared iPad. Pick red or blue."; return; }
  const profile = seat === "board"
    ? { name, team: null, role: "board", seat: "board", noBoard: false }
    : { name, team: seat, role: val("role") || "operative", seat, noBoard };
  save("cn-profile", profile);
  try {
    const body = { name: profile.name, team: profile.team, role: profile.role };
    if (kind === "create" && profile.noBoard) body.noBoard = true;
    if (kind === "join") body.code = document.getElementById("code").value;
    const data = await api(`/api/${kind}`, "POST", body);
    startSession(data);
  } catch (e) { err.textContent = e.message; }
}

function startSession(data) {
  session = { code: data.code, playerId: data.playerId };
  save("cn-session", session);
  S = data.state; keyShown = null; overDismissed = false;
  history.replaceState(null, "", location.pathname);
  render();
}

document.addEventListener("click", async (e) => {
  const cardEl = e.target.closest("[data-card]");
  if (cardEl) {
    if (S && S.phase === "guess" && cardEl.classList.contains("tap")) act({ type: "guess", index: Number(cardEl.dataset.card) });
    return;
  }
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const a = el.dataset.act;
  if (a === "create" || a === "join") return doHome(a);
  if (a === "solo") {
    try {
      const data = await api("/api/create", "POST", { singleDevice: true });
      startSession(data);
      await act({ type: "start" });
    } catch (err) { homeMsg = err.message; toast(err.message); }
    return;
  }
  if (a === "seat") return act({ type: "profile", team: el.dataset.team, role: el.dataset.role });
  if (a === "start") return act({ type: "start" });
  if (a === "clue") return submitClue();
  if (a === "endturn") return act({ type: "endTurn" });
  if (a === "lobby") return act({ type: "lobby" });
  if (a === "newgame-now") return act({ type: "start", force: true });
  if (a === "newgame") { if (S.phase === "over" || confirm("Start a new game? The current board will be thrown away.")) act({ type: "start", force: true }); return; }
  if (a === "dismiss") { overDismissed = true; return render(); }
  if (a === "key") { const solo = S.settings.singleDevice; const cur = keyShown === null ? !solo : keyShown; keyShown = !cur; return render(); }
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
