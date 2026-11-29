import { test } from "node:test";
import assert from "node:assert/strict";
import * as g from "../netlify/functions/lib/game.js";
import { WORDS } from "../netlify/functions/lib/words.js";

// Small seeded random generator so tests are repeatable.
function seeded(seed = 1) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function seated() {
  const room = g.newRoom("TEST");
  g.addPlayer(room, { id: "rs", name: "RedSpy", team: "red", role: "spymaster" });
  g.addPlayer(room, { id: "bs", name: "BlueSpy", team: "blue", role: "spymaster" });
  g.addPlayer(room, { id: "bd", name: "Board", role: "board" });
  return room;
}

function setup() {
  const room = seated();
  g.startGame(room, "rs", seeded(7));
  return room;
}

const cardsOf = (room, color) => room.game.board.map((c, i) => ({ ...c, i })).filter((c) => c.color === color);
const spyId = (room) => (room.game.turn === "red" ? "rs" : "bs");

test("word list is big enough, unique and single words", () => {
  assert.ok(WORDS.length >= 1277);
  assert.equal(new Set(WORDS.map((w) => w.toLowerCase())).size, WORDS.length);
  for (const w of WORDS) assert.match(w, /^[A-Za-z]+$/);
});

test("board has the standard layout, 25 unique words", () => {
  for (let seed = 1; seed <= 50; seed++) {
    const { board, startingTeam } = g.generateBoard(seeded(seed));
    assert.equal(board.length, 25);
    assert.equal(new Set(board.map((c) => c.word)).size, 25);
    const count = (c) => board.filter((x) => x.color === c).length;
    assert.equal(count(startingTeam), 9);
    assert.equal(count(g.other(startingTeam)), 8);
    assert.equal(count("neutral"), 7);
    assert.equal(count("assassin"), 1);
  }
});

test("starting team is randomized", () => {
  const starters = new Set();
  for (let seed = 1; seed <= 30; seed++) starters.add(g.generateBoard(seeded(seed)).startingTeam);
  assert.equal(starters.size, 2);
});

test("start waits for both codemasters and the board, and any of them can press it", () => {
  const room = g.newRoom("X");
  g.addPlayer(room, { id: "rs", name: "Ann", team: "red", role: "spymaster" });
  assert.throws(() => g.startGame(room, "rs"), /Waiting for the blue codemaster/);
  g.addPlayer(room, { id: "bs", name: "Cy", team: "blue", role: "spymaster" });
  assert.throws(() => g.startGame(room, "bs"), /Waiting for the board/);
  g.addPlayer(room, { id: "bd", name: "iPad", role: "board" });
  for (const id of ["rs", "bs", "bd"]) {
    const again = g.newRoom("Y" + id);
    g.addPlayer(again, { id: "rs", name: "Ann", team: "red", role: "spymaster" });
    g.addPlayer(again, { id: "bs", name: "Cy", team: "blue", role: "spymaster" });
    g.addPlayer(again, { id: "bd", name: "iPad", role: "board" });
    g.startGame(again, id, seeded(3));
    assert.equal(again.game.phase, "clue");
  }
  g.startGame(room, "bd", seeded(3));
  assert.equal(room.game.phase, "clue");
});

test("only one of each seat, and a join takes the other color", () => {
  const room = g.newRoom("X");
  g.addPlayer(room, { id: "a", name: "", team: "blue", role: "spymaster" });
  assert.equal(room.players[0].name, "Blue");
  assert.throws(() => g.addPlayer(room, { id: "b", name: "B", team: "blue", role: "spymaster" }), /taken/);
  const other = g.addPlayer(room, { id: "c", name: "Ann", role: "spymaster", team: "blue", assignOther: true });
  assert.equal(other.team, "red");
  assert.equal(other.role, "spymaster");
  assert.throws(() => g.addPlayer(room, { id: "d", name: "Dee", role: "spymaster", assignOther: true }), /Both codemaster seats are taken/);
  g.addPlayer(room, { id: "bd", name: "", role: "board" });
  assert.equal(room.players.find((p) => p.role === "board").name, "Board");
  assert.throws(() => g.addPlayer(room, { id: "bd2", name: "Other", role: "board" }), /board seat is already taken/);
  assert.throws(() => g.addPlayer(room, { id: "op", name: "Op", role: "operative" }), /codemaster or as the board/);
  const names = g.newRoom("N");
  g.addPlayer(names, { id: "a", name: "Ann", team: "red", role: "spymaster" });
  assert.throws(() => g.addPlayer(names, { id: "b", name: "ann", team: "blue", role: "spymaster" }), /name is already taken/);
});

test("clue validation", () => {
  const room = setup();
  const spy = spyId(room);
  const word = room.game.board[0].word;
  assert.throws(() => g.giveClue(room, spy, "two words", 2), /one word/);
  assert.throws(() => g.giveClue(room, spy, "", 2), /Enter a clue/);
  assert.throws(() => g.giveClue(room, spy, "abc123", 2), /letters only/i);
  assert.throws(() => g.giveClue(room, spy, word.toLowerCase(), 2), /board/);
  assert.throws(() => g.giveClue(room, spy, "fine", 0), /between 1 and 9/);
  assert.throws(() => g.giveClue(room, spy, "fine", 10), /between 1 and 9/);
  assert.throws(() => g.giveClue(room, spy === "rs" ? "bs" : "rs", "fine", 2), /Only the/);
  assert.throws(() => g.giveClue(room, "bd", "fine", 2), /Only the/);
  g.giveClue(room, spy, "fine", 2);
  assert.equal(room.game.phase, "guess");
  assert.equal(room.game.guessesLeft, 3);
});

test("only the board can guess", () => {
  const room = setup();
  const spy = spyId(room);
  assert.throws(() => g.guess(room, "bd", 0), /clue first/);
  g.giveClue(room, spy, "fine", 1);
  assert.throws(() => g.guess(room, "rs", 0), /board/);
  assert.throws(() => g.guess(room, "bs", 0), /board/);
  assert.throws(() => g.guess(room, "nobody", 0), /not in this room/);
  assert.throws(() => g.guess(room, "bd", 99), /does not exist/);
});

test("correct guesses keep the turn until number+1 guesses are used", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 1);
  const mine = cardsOf(room, t);
  g.guess(room, "bd", mine[0].i);
  assert.equal(room.game.turn, t);
  assert.throws(() => g.guess(room, "bd", mine[0].i), /already revealed/);
  g.guess(room, "bd", mine[1].i); // second guess is the bonus guess
  assert.equal(room.game.turn, g.other(t));
  assert.equal(room.game.phase, "clue");
});

test("neutral card ends the turn", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 3);
  g.guess(room, "bd", cardsOf(room, "neutral")[0].i);
  assert.equal(room.game.turn, g.other(t));
});

test("opponent card ends the turn and counts for the opponent", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 3);
  const before = g.remaining(room)[g.other(t)];
  g.guess(room, "bd", cardsOf(room, g.other(t))[0].i);
  assert.equal(g.remaining(room)[g.other(t)], before - 1);
  assert.equal(room.game.turn, g.other(t));
});

test("assassin loses the game", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 3);
  g.guess(room, "bd", cardsOf(room, "assassin")[0].i);
  assert.equal(room.game.phase, "over");
  assert.equal(room.game.winner, g.other(t));
  assert.equal(room.game.winBy, "assassin");
});

test("end turn needs at least one guess and only the board can end it", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 3);
  assert.throws(() => g.passTurn(room, "bd"), /at least one guess/);
  g.guess(room, "bd", cardsOf(room, t)[0].i);
  assert.throws(() => g.passTurn(room, spyId(room)), /Only the board/);
  g.passTurn(room, "bd");
  assert.equal(room.game.turn, g.other(t));
});

test("team wins by revealing all of its cards", () => {
  const room = setup();
  const t = room.game.turn;
  const mine = cardsOf(room, t);
  assert.equal(mine.length, 9);
  g.giveClue(room, spyId(room), "fine", 9);
  for (const c of mine) g.guess(room, "bd", c.i);
  assert.equal(room.game.phase, "over");
  assert.equal(room.game.winner, t);
  assert.equal(g.remaining(room)[t], 0);
});

test("opponent wins if their last card is revealed by the other team", () => {
  const room = setup();
  const t = room.game.turn;
  const o = g.other(t);
  const theirs = cardsOf(room, o);
  theirs.slice(0, -1).forEach((c) => (room.game.board[c.i].revealed = true));
  g.giveClue(room, spyId(room), "fine", 1);
  g.guess(room, "bd", theirs.at(-1).i);
  assert.equal(room.game.winner, o);
});

test("codemasters see the full key and the board never sees an unrevealed color", () => {
  const room = setup();
  const board = g.viewFor(room, "bd");
  assert.equal(board.you.role, "board");
  assert.ok(board.board.every((c) => c.color === null));
  assert.ok(!JSON.stringify(board.board).includes("assassin"));
  const spy = g.viewFor(room, "rs");
  assert.ok(spy.board.every((c) => c.color));
  assert.ok(spy.board.some((c) => c.color === "assassin"));
  const t = room.game.turn;
  g.giveClue(room, spyId(room), "fine", 2);
  const mine = cardsOf(room, t);
  g.guess(room, "bd", mine[0].i);
  const after = g.viewFor(room, "bd");
  assert.equal(after.board[mine[0].i].revealed, true);
  assert.equal(after.board[mine[0].i].color, t);
  assert.ok(after.board.filter((c) => !c.revealed).every((c) => c.color === null));
  room.game.phase = "over";
  const over = g.viewFor(room, "bd");
  assert.ok(over.board.filter((c) => !c.revealed).every((c) => c.color === null));
  assert.ok(g.viewFor(room, "bs").board.every((c) => c.color));
});

test("an empty seat can be filled during a game", () => {
  const room = setup();
  g.removePlayer(room, "bs");
  const p = g.addPlayer(room, { id: "bs2", name: "Bea", role: "spymaster", assignOther: true });
  assert.equal(p.team, "blue");
  assert.equal(p.role, "spymaster");
});

test("new game after game over works and resets the board", () => {
  const room = setup();
  g.giveClue(room, spyId(room), "fine", 3);
  g.guess(room, "bd", cardsOf(room, "assassin")[0].i);
  g.startGame(room, "bd", seeded(99));
  assert.equal(room.game.phase, "clue");
  assert.ok(room.game.board.every((c) => !c.revealed));
  assert.equal(room.game.winner, null);
});

test("forcing a restart mid-game works", () => {
  const room = setup();
  assert.throws(() => g.startGame(room, "bd", seeded(5)), /already running/);
  g.startGame(room, "bd", seeded(5), undefined, true);
  assert.equal(room.game.phase, "clue");
});
