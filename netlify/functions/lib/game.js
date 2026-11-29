// Pure game logic for Codenames. No network, no storage, easy to unit test.
// Every function takes a room object and either returns a new value or mutates the room
// and throws a GameError when the action is not allowed.

import { WORDS } from "./words.js";

export const TEAMS = ["red", "blue"];
export const ROLES = ["spymaster", "operative"];
export const BOARD_SIZE = 25;
export const LOG_LIMIT = 60;

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const other = (team) => (team === "red" ? "blue" : "red");
const who = (room, p) => (room.settings.singleDevice ? cap(room.game.turn) + " team" : `${p.name} (${room.game.turn})`);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- helpers ----------

export function shuffle(arr, rng = Math.random) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function cleanName(name) {
  const n = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 16);
  if (!n) throw new GameError("Please enter a name.");
  return n;
}

function addLog(room, text) {
  room.game.log.push(text);
  if (room.game.log.length > LOG_LIMIT) room.game.log.splice(0, room.game.log.length - LOG_LIMIT);
}

export function defaultSettings() {
  return {
    // Classic rules: operatives see no colors on unrevealed cards.
    // If true, operatives see their OWN team's unrevealed words highlighted (makes the game much easier).
    operativesSeeOwnWords: false,
    // If true, a clue may not contain or be contained in any unrevealed board word (e.g. "farmer" for FARM).
    strictClues: false,
    // One-phone mode: a single "table" player runs both teams. Set when the room is created, not editable.
    singleDevice: false,
    // If true, there is no shared iPad board. Everyone plays on their own phone.
    noBoard: false
  };
}

// ---------- room and players ----------

export function newRoom(code, now = Date.now()) {
  return {
    code,
    version: 1,
    createdAt: now,
    updatedAt: now,
    settings: defaultSettings(),
    players: [],
    game: emptyGame()
  };
}

function emptyGame() {
  return {
    phase: "lobby", // lobby | clue | guess | over
    board: [],
    startingTeam: null,
    turn: null,
    clue: null, // { word, number, team }
    guessesLeft: 0,
    guessesMade: 0,
    winner: null,
    winReason: null,
    winBy: null, // "cards" | "assassin"
    log: []
  };
}

export const inProgress = (room) => room.game.phase === "clue" || room.game.phase === "guess";

export function findPlayer(room, playerId) {
  return room.players.find((p) => p.id === playerId) || null;
}

function requirePlayer(room, playerId) {
  const p = findPlayer(room, playerId);
  if (!p) throw new GameError("You are not in this room.", 403);
  return p;
}

function checkSeat(room, team, role, exceptId) {
  if (!TEAMS.includes(team)) throw new GameError("Pick red or blue.");
  if (!ROLES.includes(role)) throw new GameError("Pick spymaster or operative.");
  if (role === "spymaster") {
    const taken = room.players.find((p) => p.team === team && p.role === "spymaster" && p.id !== exceptId);
    if (taken) throw new GameError(`The ${team} spymaster seat is taken by ${taken.name}.`);
  }
}

export function addPlayer(room, { id, name, team, role }) {
  if (role === "board") return addBoardPlayer(room, { id, name });
  name = cleanName(name);
  if (room.settings.singleDevice) throw new GameError("That room is a one-phone game. Nobody else can join it.");
  if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new GameError("That name is already taken in this room.");
  }
  if (room.players.length >= 20) throw new GameError("This room is full.");
  if (inProgress(room) && role === "spymaster") {
    throw new GameError("A game is in progress. You can join as an operative for now.");
  }
  checkSeat(room, team, role, null);
  const player = { id, name, team, role };
  room.players.push(player);
  if (room.game.phase !== "lobby") addLog(room, `${name} joined the ${team} team.`);
  return player;
}

// Shared iPad "board" seat: a spectator display with no team, no key, and no controls.
export function addBoardPlayer(room, { id, name }) {
  if (room.settings.singleDevice) throw new GameError("That room is a one-phone game. Nobody else can join it.");
  if (room.settings.noBoard) throw new GameError("This room has no shared board. Join as red or blue on your phone.");
  const taken = room.players.find((p) => p.role === "board");
  if (taken) throw new GameError(`The shared board is already on ${taken.name}'s device.`);
  const raw = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 16);
  name = raw || "Board";
  if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new GameError("That name is already taken in this room.");
  }
  if (room.players.length >= 20) throw new GameError("This room is full.");
  const player = { id, name, team: null, role: "board" };
  room.players.push(player);
  if (room.game.phase !== "lobby") addLog(room, `${name} joined as the shared board.`);
  return player;
}

export const isBoard = (p) => p && p.role === "board";


// One-phone mode: the only player is the "table" and acts for whichever team is up.
export function addTablePlayer(room, id) {
  room.settings.singleDevice = true;
  const player = { id, name: "Table", team: null, role: "table" };
  room.players.push(player);
  return player;
}

const isTable = (room, p) => room.settings.singleDevice && p.role === "table";

export function setProfile(room, playerId, { team, role }) {
  const p = requirePlayer(room, playerId);
  if (room.settings.singleDevice) throw new GameError("Seats are not used in one-phone mode.");
  if (inProgress(room)) throw new GameError("You cannot change seats during a game.");
  if (role === "board") {
    if (room.settings.noBoard) throw new GameError("This room has no shared board.");
    const taken = room.players.find((x) => x.role === "board" && x.id !== p.id);
    if (taken) throw new GameError(`The shared board is already on ${taken.name}'s device.`);
    p.team = null;
    p.role = "board";
    return;
  }
  checkSeat(room, team, role, p.id);
  p.team = team;
  p.role = role;
}

export function removePlayer(room, playerId) {
  const p = requirePlayer(room, playerId);
  room.players = room.players.filter((x) => x.id !== p.id);
  if (room.game.phase !== "lobby") addLog(room, `${p.name} left.`);
  return p;
}

export function setSettings(room, playerId, patch) {
  requirePlayer(room, playerId);
  if (inProgress(room)) throw new GameError("Change settings before the game starts.");
  for (const key of ["operativesSeeOwnWords", "strictClues", "noBoard"]) {
    if (key in patch) {
      const value = Boolean(patch[key]);
      if (key === "noBoard" && value && room.players.some((p) => p.role === "board")) {
        throw new GameError("Someone is already the shared board. They need to switch seats first.");
      }
      room.settings[key] = value;
    }
  }
}

// ---------- starting a game ----------

export function generateBoard(rng = Math.random, words = WORDS) {
  const unique = [...new Set(words.map((w) => String(w).trim()).filter(Boolean))];
  if (unique.length < BOARD_SIZE) throw new Error("Word list needs at least 25 unique words.");
  const picked = shuffle(unique, rng).slice(0, BOARD_SIZE);
  const startingTeam = rng() < 0.5 ? "red" : "blue";
  const colors = shuffle(
    [
      ...Array(9).fill(startingTeam),
      ...Array(8).fill(other(startingTeam)),
      ...Array(7).fill("neutral"),
      "assassin"
    ],
    rng
  );
  return {
    startingTeam,
    board: picked.map((word, i) => ({ word, color: colors[i], revealed: false }))
  };
}

export function startGame(room, playerId, rng = Math.random, words = WORDS, force = false) {
  requirePlayer(room, playerId);
  if (inProgress(room) && !force) throw new GameError("A game is already running.");
  for (const team of room.settings.singleDevice ? [] : TEAMS) {
    const mine = room.players.filter((p) => p.team === team);
    if (!mine.some((p) => p.role === "spymaster")) throw new GameError(`The ${team} team needs a spymaster.`);
    if (!mine.some((p) => p.role === "operative")) throw new GameError(`The ${team} team needs at least one operative.`);
  }
  const { board, startingTeam } = generateBoard(rng, words);
  room.game = {
    ...emptyGame(),
    phase: "clue",
    board,
    startingTeam,
    turn: startingTeam
  };
  addLog(room, `New game. ${cap(startingTeam)} goes first with 9 cards.`);
}

export function backToLobby(room, playerId) {
  requirePlayer(room, playerId);
  room.game = emptyGame();
}

// ---------- playing ----------

export function remaining(room) {
  const r = { red: 0, blue: 0 };
  for (const c of room.game.board) if (!c.revealed && (c.color === "red" || c.color === "blue")) r[c.color]++;
  return r;
}

export function validateClue(room, rawWord) {
  const word = String(rawWord ?? "").trim();
  if (!word) throw new GameError("Enter a clue word.");
  if (/\s/.test(word)) throw new GameError("The clue must be one word, no spaces.");
  if (!/^[\p{L}][\p{L}'-]*$/u.test(word) || word.length > 24) {
    throw new GameError("Use letters only (hyphens and apostrophes are fine), up to 24 characters.");
  }
  const lower = word.toLowerCase();
  const live = room.game.board.filter((c) => !c.revealed).map((c) => c.word.toLowerCase());
  if (live.includes(lower)) throw new GameError("The clue cannot be a word on the board.");
  if (room.settings.strictClues) {
    const hit = live.find((w) => w.includes(lower) || lower.includes(w));
    if (hit) throw new GameError(`The clue is too close to the board word "${hit.toUpperCase()}".`);
  }
  return word;
}

export function giveClue(room, playerId, rawWord, rawNumber) {
  const p = requirePlayer(room, playerId);
  const g = room.game;
  if (g.phase !== "clue") throw new GameError("It is not time for a clue.");
  if (!isTable(room, p) && (p.role !== "spymaster" || p.team !== g.turn)) {
    throw new GameError(`Only the ${g.turn} spymaster can give the clue.`, 403);
  }
  const word = validateClue(room, rawWord);
  const number = Number(rawNumber);
  if (!Number.isInteger(number) || number < 1 || number > 9) throw new GameError("The number must be between 1 and 9.");
  g.clue = { word, number, team: g.turn };
  g.guessesLeft = number + 1;
  g.guessesMade = 0;
  g.phase = "guess";
  addLog(room, `${cap(g.turn)} spymaster${isTable(room, p) ? "" : " " + p.name}: "${word}" for ${number}.`);
}

function endTurn(room) {
  const g = room.game;
  g.turn = other(g.turn);
  g.phase = "clue";
  g.clue = null;
  g.guessesLeft = 0;
  g.guessesMade = 0;
  addLog(room, `${cap(g.turn)} team's turn.`);
}

function finish(room, winner, reason, by = "cards") {
  const g = room.game;
  g.phase = "over";
  g.winner = winner;
  g.winReason = reason;
  g.winBy = by;
  g.clue = null;
  g.guessesLeft = 0;
  addLog(room, `${cap(winner)} team wins! ${reason}`);
}

export function guess(room, playerId, index) {
  const p = requirePlayer(room, playerId);
  const g = room.game;
  if (g.phase !== "guess") throw new GameError("Wait for the spymaster's clue first.");
  if (!isTable(room, p) && (p.role !== "operative" || p.team !== g.turn)) {
    throw new GameError(`Only ${g.turn} operatives can guess right now.`, 403);
  }
  if (!Number.isInteger(index) || index < 0 || index >= g.board.length) throw new GameError("That card does not exist.");
  const card = g.board[index];
  if (card.revealed) throw new GameError("That card is already revealed.");

  card.revealed = true;
  g.guessesMade++;
  g.guessesLeft--;
  const team = g.turn;
  const word = card.word.toUpperCase();

  if (card.color === "assassin") {
    addLog(room, `${who(room, p)} picked ${word}. It was the assassin!`);
    finish(room, other(team), `${cap(team)} hit the assassin.`, "assassin");
    return card;
  }

  const left = remaining(room);
  if (card.color === "neutral") {
    addLog(room, `${who(room, p)} picked ${word}. Neutral bystander. Turn over.`);
    endTurn(room);
  } else if (card.color === team) {
    addLog(room, `${who(room, p)} picked ${word}. Correct!`);
    if (left[team] === 0) finish(room, team, "All their cards are found.");
    else if (g.guessesLeft <= 0) {
      addLog(room, "No guesses left.");
      endTurn(room);
    }
  } else {
    addLog(room, `${who(room, p)} picked ${word}. That belongs to ${card.color}. Turn over.`);
    if (left[card.color] === 0) finish(room, card.color, "Their last card was revealed.");
    else endTurn(room);
  }
  return card;
}

export function passTurn(room, playerId) {
  const p = requirePlayer(room, playerId);
  const g = room.game;
  if (g.phase !== "guess") throw new GameError("There is no turn to end yet.");
  if (!isTable(room, p) && p.team !== g.turn) throw new GameError("It is not your team's turn.", 403);
  if (g.guessesMade < 1) throw new GameError("Make at least one guess before ending the turn.");
  addLog(room, `${isTable(room, p) ? cap(g.turn) + " team" : p.name} ended the ${g.turn} turn.`);
  endTurn(room);
}

// ---------- what each player is allowed to see ----------

export function viewFor(room, playerId) {
  const me = findPlayer(room, playerId);
  const g = room.game;
  const over = g.phase === "over";
  const canSeeAll = over || (me && (me.role === "spymaster" || isTable(room, me)));

  const board = g.board.map((c) => {
    let color = null;
    if (c.revealed || canSeeAll) color = c.color;
    else if (
      room.settings.operativesSeeOwnWords &&
      me && me.role === "operative" && c.color === me.team
    ) color = c.color;
    return { word: c.word, revealed: c.revealed, color };
  });

  return {
    code: room.code,
    version: room.version,
    settings: room.settings,
    you: me ? { id: me.id, name: me.name, team: me.team, role: me.role } : null,
    players: room.players.map((p) => ({ name: p.name, team: p.team, role: p.role, you: p.id === playerId })),
    phase: g.phase,
    turn: g.turn,
    startingTeam: g.startingTeam,
    clue: g.clue,
    guessesLeft: g.guessesLeft,
    guessesMade: g.guessesMade,
    remaining: g.board.length ? remaining(room) : null,
    winner: g.winner,
    winReason: g.winReason,
    winBy: g.winBy,
    board,
    log: g.log.slice(-30)
  };
}
