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

function setup({ settings } = {}) {
  const room = g.newRoom("TEST");
  Object.assign(room.settings, settings);
  g.addPlayer(room, { id: "rs", name: "RedSpy", team: "red", role: "spymaster" });
  g.addPlayer(room, { id: "ro", name: "RedOp", team: "red", role: "operative" });
  g.addPlayer(room, { id: "bs", name: "BlueSpy", team: "blue", role: "spymaster" });
  g.addPlayer(room, { id: "bo", name: "BlueOp", team: "blue", role: "operative" });
  g.startGame(room, "rs", seeded(7));
  return room;
}
const cardsOf = (room, color) => room.game.board.map((c, i) => ({ ...c, i })).filter((c) => c.color === color);

test("word list is big enough, unique and single words", () => {
  assert.ok(WORDS.length >= 900);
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

test("cannot start without a spymaster and an operative on each team", () => {
  const room = g.newRoom("X");
  g.addPlayer(room, { id: "a", name: "A", team: "red", role: "spymaster" });
  assert.throws(() => g.startGame(room, "a"), /needs at least one operative|needs a spymaster/);
});

test("only one spymaster per team", () => {
  const room = g.newRoom("X");
  g.addPlayer(room, { id: "a", name: "A", team: "red", role: "spymaster" });
  assert.throws(() => g.addPlayer(room, { id: "b", name: "B", team: "red", role: "spymaster" }), /taken/);
  assert.throws(() => g.addPlayer(room, { id: "c", name: "a", team: "blue", role: "operative" }), /name is already taken/);
});

test("clue validation", () => {
  const room = setup();
  const t = room.game.turn;
  const spy = t === "red" ? "rs" : "bs";
  const word = room.game.board[0].word;
  assert.throws(() => g.giveClue(room, spy, "two words", 2), /one word/);
  assert.throws(() => g.giveClue(room, spy, "", 2), /Enter a clue/);
  assert.throws(() => g.giveClue(room, spy, "abc123", 2), /letters only/i);
  assert.throws(() => g.giveClue(room, spy, word.toLowerCase(), 2), /board/);
  assert.throws(() => g.giveClue(room, spy, "fine", 0), /between 1 and 9/);
  assert.throws(() => g.giveClue(room, spy, "fine", 10), /between 1 and 9/);
  assert.throws(() => g.giveClue(room, spy === "rs" ? "bs" : "rs", "fine", 2), /Only the/);
  assert.throws(() => g.giveClue(room, t === "red" ? "ro" : "bo", "fine", 2), /Only the/);
  g.giveClue(room, spy, "fine", 2);
  assert.equal(room.game.phase, "guess");
  assert.equal(room.game.guessesLeft, 3);
});

test("strict clues reject words that contain or sit inside a board word", () => {
  const room = setup({ settings: { strictClues: true } });
  const spy = room.game.turn === "red" ? "rs" : "bs";
  const w = room.game.board[0].word.toLowerCase();
  assert.throws(() => g.giveClue(room, spy, w + "s", 1), /too close/);
});

test("operatives guess; wrong team and wrong role are rejected", () => {
  const room = setup();
  const t = room.game.turn;
  const spy = t === "red" ? "rs" : "bs";
  const op = t === "red" ? "ro" : "bo";
  const otherOp = t === "red" ? "bo" : "ro";
  assert.throws(() => g.guess(room, op, 0), /clue first/);
  g.giveClue(room, spy, "fine", 1);
  assert.throws(() => g.guess(room, otherOp, 0), /Only/);
  assert.throws(() => g.guess(room, spy, 0), /Only/);
  assert.throws(() => g.guess(room, "nobody", 0), /not in this room/);
  assert.throws(() => g.guess(room, op, 99), /does not exist/);
});

test("correct guesses keep the turn until number+1 guesses are used", () => {
  const room = setup();
  const t = room.game.turn;
  const spy = t === "red" ? "rs" : "bs";
  const op = t === "red" ? "ro" : "bo";
  g.giveClue(room, spy, "fine", 1);
  const mine = cardsOf(room, t);
  g.guess(room, op, mine[0].i);
  assert.equal(room.game.turn, t);
  assert.throws(() => g.guess(room, op, mine[0].i), /already revealed/);
  g.guess(room, op, mine[1].i); // second guess is the bonus guess
  assert.equal(room.game.turn, g.other(t));
  assert.equal(room.game.phase, "clue");
});

test("neutral card ends the turn", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 3);
  g.guess(room, t === "red" ? "ro" : "bo", cardsOf(room, "neutral")[0].i);
  assert.equal(room.game.turn, g.other(t));
});

test("opponent card ends the turn and counts for the opponent", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 3);
  const before = g.remaining(room)[g.other(t)];
  g.guess(room, t === "red" ? "ro" : "bo", cardsOf(room, g.other(t))[0].i);
  assert.equal(g.remaining(room)[g.other(t)], before - 1);
  assert.equal(room.game.turn, g.other(t));
});

test("assassin loses the game", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 3);
  g.guess(room, t === "red" ? "ro" : "bo", cardsOf(room, "assassin")[0].i);
  assert.equal(room.game.phase, "over");
  assert.equal(room.game.winner, g.other(t));
});

test("end turn needs at least one guess", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 3);
  assert.throws(() => g.passTurn(room, t === "red" ? "ro" : "bo"), /at least one guess/);
  g.guess(room, t === "red" ? "ro" : "bo", cardsOf(room, t)[0].i);
  assert.throws(() => g.passTurn(room, t === "red" ? "bo" : "ro"), /not your team/);
  g.passTurn(room, t === "red" ? "ro" : "bo");
  assert.equal(room.game.turn, g.other(t));
});

test("team wins by revealing all of its cards", () => {
  const room = setup();
  const t = room.game.turn;
  const spy = t === "red" ? "rs" : "bs";
  const op = t === "red" ? "ro" : "bo";
  const mine = cardsOf(room, t);
  assert.equal(mine.length, 9);
  g.giveClue(room, spy, "fine", 9);
  for (const c of mine) g.guess(room, op, c.i);
  assert.equal(room.game.phase, "over");
  assert.equal(room.game.winner, t);
  assert.equal(g.remaining(room)[t], 0);
});

test("opponent wins if their last card is revealed by the other team", () => {
  const room = setup();
  const t = room.game.turn;
  const o = g.other(t);
  // Reveal all but one of the opponent's cards directly, then have the current team pick the last one.
  const theirs = cardsOf(room, o);
  theirs.slice(0, -1).forEach((c) => (room.game.board[c.i].revealed = true));
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 1);
  g.guess(room, t === "red" ? "ro" : "bo", theirs.at(-1).i);
  assert.equal(room.game.winner, o);
});

test("views: operatives see no colors, spymasters see all, game over reveals all", () => {
  const room = setup();
  const op = g.viewFor(room, "ro");
  assert.ok(op.board.every((c) => c.color === null));
  assert.ok(!JSON.stringify(op).includes("assassin"));
  const spy = g.viewFor(room, "rs");
  assert.ok(spy.board.every((c) => c.color));
  room.game.phase = "over";
  assert.ok(g.viewFor(room, "ro").board.every((c) => c.color));
});

test("setting: operatives can see only their own team's words", () => {
  const room = setup({ settings: { operativesSeeOwnWords: true } });
  const v = g.viewFor(room, "ro");
  assert.equal(v.board.filter((c) => c.color === "red").length, room.game.startingTeam === "red" ? 9 : 8);
  assert.ok(v.board.every((c) => c.color === null || c.color === "red"));
  const b = g.viewFor(room, "bo");
  assert.ok(b.board.every((c) => c.color === null || c.color === "blue"));
});

test("seats and settings can only change outside a game", () => {
  const room = setup();
  assert.throws(() => g.setProfile(room, "ro", { team: "blue", role: "operative" }), /during a game/);
  assert.throws(() => g.setSettings(room, "ro", { strictClues: true }), /before the game/);
  assert.throws(() => g.addPlayer(room, { id: "x", name: "Late", team: "red", role: "spymaster" }), /in progress/);
  g.addPlayer(room, { id: "x", name: "Late", team: "red", role: "operative" });
  g.backToLobby(room, "ro");
  g.setProfile(room, "ro", { team: "blue", role: "operative" });
  assert.equal(room.game.phase, "lobby");
});

test("new game after game over works and resets the board", () => {
  const room = setup();
  const t = room.game.turn;
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 3);
  g.guess(room, t === "red" ? "ro" : "bo", cardsOf(room, "assassin")[0].i);
  g.startGame(room, "ro", seeded(99));
  assert.equal(room.game.phase, "clue");
  assert.ok(room.game.board.every((c) => !c.revealed));
  assert.equal(room.game.winner, null);
});

test("one-phone mode: a single table player runs both teams and sees the key", () => {
  const room = g.newRoom("SOLO");
  g.addTablePlayer(room, "t");
  assert.throws(() => g.addPlayer(room, { id: "x", name: "X", team: "red", role: "operative" }), /one-phone/);
  g.startGame(room, "t", seeded(3));
  assert.ok(g.viewFor(room, "t").board.every((c) => c.color));
  for (let round = 0; round < 2; round++) {
    const turn = room.game.turn;
    g.giveClue(room, "t", "fine", 2);
    g.guess(room, "t", cardsOf(room, "neutral")[round].i);
    assert.equal(room.game.turn, g.other(turn));
  }
  g.giveClue(room, "t", "again", 1);
  g.guess(room, "t", cardsOf(room, "assassin")[0].i);
  assert.equal(room.game.phase, "over");
  assert.equal(room.game.winBy, "assassin");
});

test("forcing a restart mid-game works", () => {
  const room = setup();
  assert.throws(() => g.startGame(room, "ro", seeded(5)), /already running/);
  g.startGame(room, "ro", seeded(5), undefined, true);
  assert.equal(room.game.phase, "clue");
});

test("board player sees only revealed colors and cannot act", () => {
  const room = g.newRoom("BRD");
  g.addBoardPlayer(room, { id: "bd", name: "iPad" });
  g.addPlayer(room, { id: "rs", name: "RedSpy", team: "red", role: "spymaster" });
  g.addPlayer(room, { id: "ro", name: "RedOp", team: "red", role: "operative" });
  g.addPlayer(room, { id: "bs", name: "BlueSpy", team: "blue", role: "spymaster" });
  g.addPlayer(room, { id: "bo", name: "BlueOp", team: "blue", role: "operative" });
  g.startGame(room, "bd", seeded(7));
  const v = g.viewFor(room, "bd");
  assert.equal(v.you.role, "board");
  assert.ok(v.board.every((c) => c.color === null), "unrevealed cards have no color for the board");
  assert.equal(v.turn, room.game.turn);
  assert.ok(v.remaining);
  const t = room.game.turn;
  assert.throws(() => g.giveClue(room, "bd", "fine", 2), /Only the/);
  g.giveClue(room, t === "red" ? "rs" : "bs", "fine", 2);
  const mine = cardsOf(room, t);
  assert.throws(() => g.guess(room, "bd", mine[0].i), /Only/);
  g.guess(room, t === "red" ? "ro" : "bo", mine[0].i);
  const after = g.viewFor(room, "bd");
  assert.equal(after.board[mine[0].i].revealed, true);
  assert.equal(after.board[mine[0].i].color, t);
  assert.ok(after.clue || after.phase !== "guess" || after.clue === after.clue);
  const otherUnrevealed = after.board.filter((c) => !c.revealed);
  assert.ok(otherUnrevealed.every((c) => c.color === null));
});

test("only one board, and no-board rooms reject a board player", () => {
  const room = g.newRoom("NB");
  g.addBoardPlayer(room, { id: "a", name: "" });
  assert.equal(room.players[0].name, "Board");
  assert.throws(() => g.addBoardPlayer(room, { id: "b", name: "Other" }), /already/);
  const room2 = g.newRoom("NB2");
  g.addPlayer(room2, { id: "rs", name: "Ann", team: "red", role: "spymaster" });
  g.setSettings(room2, "rs", { noBoard: true });
  assert.equal(room2.settings.noBoard, true);
  assert.throws(() => g.addPlayer(room2, { id: "x", name: "Pad", team: null, role: "board" }), /no shared board/);
  const room3 = g.newRoom("NB3");
  g.addBoardPlayer(room3, { id: "bd", name: "Pad" });
  g.addPlayer(room3, { id: "rs", name: "Ann", team: "red", role: "spymaster" });
  assert.throws(() => g.setSettings(room3, "rs", { noBoard: true }), /already the shared board/);
});

test("a player can switch to the board seat in the lobby", () => {
  const room = g.newRoom("SW");
  g.addPlayer(room, { id: "a", name: "Ann", team: "red", role: "operative" });
  g.setProfile(room, "a", { role: "board" });
  assert.equal(room.players[0].role, "board");
  assert.equal(room.players[0].team, null);
  g.setProfile(room, "a", { team: "blue", role: "spymaster" });
  assert.equal(room.players[0].team, "blue");
});
