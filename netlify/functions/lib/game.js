// Pure game logic for Codenames. No network, no storage, easy to unit test.
// A room has exactly three seats: the red codemaster, the blue codemaster, and the shared board.
// Codemasters give clues. Guesses happen on the board. The board never learns unrevealed colors.

import { WORDS } from "./words.js";

export const TEAMS = ["red", "blue"];
export const BOARD_SIZE = 25;
export const LOG_LIMIT = 60;

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export const other = (team) => (team === "red" ? "blue" : "red");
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

export function cleanName(name, fallback) {
  const n = String(name ?? "").replace(/\s+/g, " ").trim().slice(0, 16);
  if (n) return n;
  if (fallback) return fallback;
  throw new GameError("Please enter a name.");
}

function addLog(room, text) {
  room.game.log.push(text);
  if (room.game.log.length > LOG_LIMIT) room.game.log.splice(0, room.game.log.length - LOG_LIMIT);
}

function ensureUniqueName(room, name) {
  if (room.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) {
    throw new GameError("That name is already taken in this room.");
  }
}

function openCodemasterSeats(room) {
  return TEAMS.filter((team) => !room.players.some((p) => p.role === "spymaster" && p.team === team));
}

// ---------- room and players ----------

export function newRoom(code, now = Date.now()) {
  return {
    code,
    version: 1,
    createdAt: now,
    updatedAt: now,
    settings: {},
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

// team is set when the room creator picks a color.
// assignOther (a join) takes the remaining color and ignores any requested team.
function addCodemaster(room, { id, name, team, assignOther }) {
  const open = openCodemasterSeats(room);
  let seat = team;
  if (assignOther || seat == null || seat === "") {
    if (open.length === 0) throw new GameError("Both codemaster seats are taken.");
    seat = open[0];
  } else {
    if (!TEAMS.includes(seat)) throw new GameError("Pick red or blue.");
    if (!open.includes(seat)) throw new GameError(`The ${seat} codemaster seat is taken.`);
  }
  const playerName = cleanName(name, cap(seat));
  ensureUniqueName(room, playerName);
  const player = { id, name: playerName, team: seat, role: "spymaster" };
  room.players.push(player);
  if (room.game.phase !== "lobby") addLog(room, `${playerName} joined as the ${seat} codemaster.`);
  return player;
}

// Shared iPad or TV. It shows the words and accepts guesses, and never receives the key.
export function addBoardPlayer(room, { id, name }) {
  if (room.players.some((p) => p.role === "board")) {
    throw new GameError("The board seat is already taken.");
  }
  const playerName = cleanName(name, "Board");
  ensureUniqueName(room, playerName);
  const player = { id, name: playerName, team: null, role: "board" };
  room.players.push(player);
  if (room.game.phase !== "lobby") addLog(room, `${playerName} joined as the board.`);
  return player;
}

export function addPlayer(room, opts) {
  if (opts.role === "board") return addBoardPlayer(room, opts);
  if (opts.role !== "spymaster") throw new GameError("Join as a codemaster or as the board.");
  return addCodemaster(room, opts);
}

export function removePlayer(room, playerId) {
  const p = requirePlayer(room, playerId);
  room.players = room.players.filter((x) => x.id !== p.id);
  if (room.game.phase !== "lobby") addLog(room, `${p.name} left.`);
  return p;
}

function hasCodemaster(room, team) {
  return room.players.some((p) => p.role === "spymaster" && p.team === team);
}

function hasBoard(room) {
  return room.players.some((p) => p.role === "board");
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
  if (!hasCodemaster(room, "red")) throw new GameError("Waiting for the red codemaster.");
  if (!hasCodemaster(room, "blue")) throw new GameError("Waiting for the blue codemaster.");
  if (!hasBoard(room)) throw new GameError("Waiting for the board.");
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
  return word;
}

export function giveClue(room, playerId, rawWord, rawNumber) {
  const p = requirePlayer(room, playerId);
  const g = room.game;
  if (g.phase !== "clue") throw new GameError("It is not time for a clue.");
  if (p.role !== "spymaster" || p.team !== g.turn) {
    throw new GameError(`Only the ${g.turn} codemaster can give the clue.`, 403);
  }
  const word = validateClue(room, rawWord);
  const number = Number(rawNumber);
  if (!Number.isInteger(number) || number < 1 || number > 9) throw new GameError("The number must be between 1 and 9.");
  g.clue = { word, number, team: g.turn };
  g.guessesLeft = number + 1;
  g.guessesMade = 0;
  g.phase = "guess";
  addLog(room, `${cap(g.turn)} codemaster ${p.name}: "${word}" for ${number}.`);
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
  if (g.phase !== "guess") throw new GameError("Wait for the codemaster's clue first.");
  if (p.role !== "board") throw new GameError("Guesses are made on the board.", 403);
  if (!Number.isInteger(index) || index < 0 || index >= g.board.length) throw new GameError("That card does not exist.");
  const card = g.board[index];
  if (card.revealed) throw new GameError("That card is already revealed.");

  card.revealed = true;
  g.guessesMade++;
  g.guessesLeft--;
  const team = g.turn;
  const word = card.word.toUpperCase();

  if (card.color === "assassin") {
    addLog(room, `${p.name} picked ${word}. It was the assassin!`);
    finish(room, other(team), `${cap(team)} hit the assassin.`, "assassin");
    return card;
  }

  const left = remaining(room);
  if (card.color === "neutral") {
    addLog(room, `${p.name} picked ${word}. Neutral bystander. Turn over.`);
    endTurn(room);
  } else if (card.color === team) {
    addLog(room, `${p.name} picked ${word}. Correct!`);
    if (left[team] === 0) finish(room, team, "All their cards are found.");
    else if (g.guessesLeft <= 0) {
      addLog(room, "No guesses left.");
      endTurn(room);
    }
  } else {
    addLog(room, `${p.name} picked ${word}. That belongs to ${card.color}. Turn over.`);
    if (left[card.color] === 0) finish(room, card.color, "Their last card was revealed.");
    else endTurn(room);
  }
  return card;
}

export function passTurn(room, playerId) {
  const p = requirePlayer(room, playerId);
  const g = room.game;
  if (g.phase !== "guess") throw new GameError("There is no turn to end yet.");
  if (p.role !== "board") throw new GameError("Only the board can end the turn.", 403);
  if (g.guessesMade < 1) throw new GameError("Make at least one guess before ending the turn.");
  addLog(room, `${p.name} ended the ${g.turn} turn.`);
  endTurn(room);
}

// ---------- what each player is allowed to see ----------

export function viewFor(room, playerId) {
  const me = findPlayer(room, playerId);
  const g = room.game;
  // Codemasters always see the full key. The board sees a color only after that card is revealed.
  const seesKey = me && me.role === "spymaster";

  const board = g.board.map((c) => ({
    word: c.word,
    revealed: c.revealed,
    color: c.revealed || seesKey ? c.color : null
  }));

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
