// Exercises the HTTP handler end to end with an in-memory store that mimics Netlify Blobs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { handle } from "../netlify/functions/lib/handler.js";

function fakeStore() {
  const data = new Map();
  let n = 0;
  return {
    async get(k) { const e = data.get(k); return e ? structuredClone(e.v) : null; },
    async getWithMetadata(k) { const e = data.get(k); return e ? { data: structuredClone(e.v), etag: e.etag } : null; },
    async setJSON(k, v, opts = {}) {
      const e = data.get(k);
      if (opts.onlyIfNew && e) return { modified: false };
      if (opts.onlyIfMatch && (!e || e.etag !== opts.onlyIfMatch)) return { modified: false };
      const etag = String(++n);
      data.set(k, { v: structuredClone(v), etag });
      return { modified: true, etag };
    },
    async delete(k) { data.delete(k); },
    async list() { return { blobs: [...data.keys()].map((key) => ({ key })) }; }
  };
}

const call = async (store, method, path, body, now) => {
  const req = new Request("http://x" + path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
    headers: { "content-type": "application/json" }
  });
  const res = await handle(req, store, now);
  return { status: res.status, ...(await res.json()) };
};

async function makeRoom(store) {
  const a = await call(store, "POST", "/api/create", { name: "Ann", team: "red" });
  assert.equal(a.status, 200);
  const code = a.code;
  const pad = await call(store, "POST", "/api/join", { code: code.toLowerCase(), name: "iPad", role: "board" });
  const cy = await call(store, "POST", "/api/join", { code, name: "Cy", role: "spymaster", team: "red" });
  assert.equal(pad.status, 200);
  assert.equal(cy.status, 200);
  assert.equal(cy.state.you.team, "blue", "a joining codemaster gets the other color");
  return { code, ann: a.playerId, pad: pad.playerId, cy: cy.playerId };
}

test("create, join, start, clue, guess over the API", async () => {
  const store = fakeStore();
  const r = await makeRoom(store);
  const act = (player, body) => call(store, "POST", "/api/action", { code: r.code, player, ...body });

  assert.equal((await act(r.pad, { type: "start" })).status, 200);
  let board = (await call(store, "GET", `/api/state?code=${r.code}&player=${r.pad}`)).state;
  assert.equal(board.phase, "clue");
  assert.ok(board.board.every((c) => c.color === null), "the board must not receive colors");

  const spyId = board.turn === "red" ? r.ann : r.cy;
  const otherId = board.turn === "red" ? r.cy : r.ann;
  const spyView = (await call(store, "GET", `/api/state?code=${r.code}&player=${spyId}`)).state;
  assert.ok(spyView.board.every((c) => c.color), "the codemaster receives the full key");
  assert.ok(spyView.board.some((c) => c.color === "assassin"));

  assert.equal((await act(r.pad, { type: "clue", word: "hint", number: 2 })).status, 403);
  assert.equal((await act(otherId, { type: "clue", word: "hint", number: 2 })).status, 403);
  const bad = await act(spyId, { type: "clue", word: spyView.board[0].word, number: 2 });
  assert.equal(bad.status, 400);
  assert.equal((await act(spyId, { type: "clue", word: "hint", number: 2 })).status, 200);

  const mine = spyView.board.findIndex((c) => c.color === board.turn);
  assert.equal((await act(spyId, { type: "guess", index: mine })).status, 403);
  const g = await act(r.pad, { type: "guess", index: mine });
  assert.equal(g.status, 200);
  assert.equal(g.state.board[mine].revealed, true);
  assert.equal(g.state.board[mine].color, board.turn);
  assert.ok(g.state.board.filter((c) => !c.revealed).every((c) => c.color === null));

  const cur = (await call(store, "GET", `/api/state?code=${r.code}&player=${r.pad}`)).state;
  const same = await call(store, "GET", `/api/state?code=${r.code}&player=${r.pad}&since=${cur.version}`);
  assert.equal(same.unchanged, true);
});

test("start stays off until all three seats are filled, and a name is optional", async () => {
  const store = fakeStore();
  const a = await call(store, "POST", "/api/create", { team: "red" });
  assert.equal(a.status, 200);
  assert.equal(a.state.you.name, "Red");
  assert.equal(a.state.you.team, "red");
  assert.equal(a.state.you.role, "spymaster");
  assert.equal((await call(store, "POST", "/api/action", { code: a.code, player: a.playerId, type: "start" })).status, 400);

  const pad = await call(store, "POST", "/api/join", { code: a.code, role: "board" });
  assert.equal(pad.status, 200);
  assert.equal(pad.state.you.role, "board");
  assert.equal(pad.state.you.name, "Board");
  assert.equal((await call(store, "POST", "/api/action", { code: a.code, player: pad.playerId, type: "start" })).status, 400);

  const blue = await call(store, "POST", "/api/join", { code: a.code, name: "Cy" });
  assert.equal(blue.status, 200);
  assert.equal(blue.state.you.team, "blue");
  assert.equal(blue.state.you.role, "spymaster");
  const started = await call(store, "POST", "/api/action", { code: a.code, player: a.playerId, type: "start" });
  assert.equal(started.status, 200);
  assert.equal(started.state.phase, "clue");
  assert.ok(started.state.board.every((c) => c.color));
});

test("errors: unknown room, unknown player, full room, missing team", async () => {
  const store = fakeStore();
  assert.equal((await call(store, "POST", "/api/join", { code: "ZZZZ", name: "A", role: "board" })).status, 404);
  assert.equal((await call(store, "POST", "/api/create", { name: "Ann" })).status, 400);
  assert.equal((await call(store, "POST", "/api/join", { code: "ABCD", name: "A", role: "operative" })).status, 400);
  const r = await makeRoom(store);
  assert.equal((await call(store, "GET", `/api/state?code=${r.code}&player=nope`)).status, 403);
  assert.equal((await call(store, "POST", "/api/join", { code: r.code, name: "Zed", role: "spymaster" })).status, 400);
  assert.equal((await call(store, "POST", "/api/join", { code: r.code, name: "Pad", role: "board" })).status, 400);
  assert.equal((await call(store, "POST", "/api/create", { team: "green" })).status, 400);
});

test("rooms expire after 24 hours of no activity", async () => {
  const store = fakeStore();
  const r = await makeRoom(store);
  const later = Date.now() + 25 * 60 * 60 * 1000;
  const res = await call(store, "GET", `/api/state?code=${r.code}&player=${r.ann}`, null, later);
  assert.equal(res.status, 404);
});

test("simultaneous joins keep one player per seat", async () => {
  const store = fakeStore();
  const a = await call(store, "POST", "/api/create", { name: "Ann", team: "blue" });
  const joins = await Promise.all([
    call(store, "POST", "/api/join", { code: a.code, name: "Cy", role: "spymaster" }),
    call(store, "POST", "/api/join", { code: a.code, name: "Dee", role: "spymaster" }),
    call(store, "POST", "/api/join", { code: a.code, name: "Pad", role: "board" })
  ]);
  assert.equal(joins.filter((j) => j.status === 200).length, 2);
  assert.equal(joins.filter((j) => j.status === 400).length, 1);
  const s = (await call(store, "GET", `/api/state?code=${a.code}&player=${a.playerId}`)).state;
  assert.equal(s.players.length, 3);
  assert.equal(s.players.filter((p) => p.role === "spymaster" && p.team === "red").length, 1);
  assert.equal(s.players.filter((p) => p.role === "spymaster" && p.team === "blue").length, 1);
  assert.equal(s.players.filter((p) => p.role === "board").length, 1);
});
