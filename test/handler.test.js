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
  const a = await call(store, "POST", "/api/create", { name: "Ann", team: "red", role: "spymaster" });
  const code = a.code;
  const join = (name, team, role) => call(store, "POST", "/api/join", { code: code.toLowerCase(), name, team, role });
  const b = await join("Ben", "red", "operative");
  const c = await join("Cy", "blue", "spymaster");
  const d = await join("Di", "blue", "operative");
  return { code, ann: a.playerId, ben: b.playerId, cy: c.playerId, di: d.playerId };
}

test("create, join, start, clue, guess over the API", async () => {
  const store = fakeStore();
  const r = await makeRoom(store);
  const act = (player, body) => call(store, "POST", "/api/action", { code: r.code, player, ...body });

  assert.equal((await act(r.ann, { type: "start" })).status, 200);
  let s = (await call(store, "GET", `/api/state?code=${r.code}&player=${r.ben}`)).state;
  assert.equal(s.phase, "clue");
  assert.ok(s.board.every((c) => c.color === null), "operative must not receive colors");

  const spyId = s.turn === "red" ? r.ann : r.cy;
  const opId = s.turn === "red" ? r.ben : r.di;
  const wrong = await act(opId, { type: "clue", word: "hint", number: 2 });
  assert.equal(wrong.status, 403);
  const spyView = (await call(store, "GET", `/api/state?code=${r.code}&player=${spyId}`)).state;
  assert.ok(spyView.board.every((c) => c.color));

  const bad = await act(spyId, { type: "clue", word: spyView.board[0].word, number: 2 });
  assert.equal(bad.status, 400);
  assert.equal((await act(spyId, { type: "clue", word: "hint", number: 2 })).status, 200);

  const mine = spyView.board.findIndex((c) => c.color === s.turn);
  const g = await act(opId, { type: "guess", index: mine });
  assert.equal(g.status, 200);
  assert.equal(g.state.board[mine].revealed, true);
  assert.equal(g.state.board[mine].color, s.turn);

  // polling: unchanged when version matches
  const cur = (await call(store, "GET", `/api/state?code=${r.code}&player=${r.ben}`)).state;
  const same = await call(store, "GET", `/api/state?code=${r.code}&player=${r.ben}&since=${cur.version}`);
  assert.equal(same.unchanged, true);
});

test("errors: unknown room, unknown player, bad join", async () => {
  const store = fakeStore();
  assert.equal((await call(store, "POST", "/api/join", { code: "ZZZZ", name: "A", team: "red", role: "operative" })).status, 404);
  const r = await makeRoom(store);
  assert.equal((await call(store, "GET", `/api/state?code=${r.code}&player=nope`)).status, 403);
  assert.equal((await call(store, "POST", "/api/join", { code: r.code, name: "Zed", team: "red", role: "spymaster" })).status, 400);
  assert.equal((await call(store, "POST", "/api/join", { code: r.code, name: "", team: "red", role: "operative" })).status, 400);
});

test("rooms expire after 24 hours of no activity", async () => {
  const store = fakeStore();
  const r = await makeRoom(store);
  const later = Date.now() + 25 * 60 * 60 * 1000;
  const res = await call(store, "GET", `/api/state?code=${r.code}&player=${r.ann}`, null, later);
  assert.equal(res.status, 404);
});

test("simultaneous actions both land thanks to retry", async () => {
  const store = fakeStore();
  const r = await makeRoom(store);
  const joins = await Promise.all(
    ["P1", "P2", "P3", "P4"].map((n) => call(store, "POST", "/api/join", { code: r.code, name: n, team: "red", role: "operative" }))
  );
  assert.ok(joins.every((j) => j.status === 200));
  const s = (await call(store, "GET", `/api/state?code=${r.code}&player=${r.ann}`)).state;
  assert.equal(s.players.length, 8);
});

test("create as the shared board, and no-board rooms reject a board joiner", async () => {
  const store = fakeStore();
  const board = await call(store, "POST", "/api/create", { name: "iPad", role: "board" });
  assert.equal(board.status, 200);
  assert.equal(board.state.you.role, "board");
  const code = board.code;
  const a = await call(store, "POST", "/api/join", { code, name: "Ann", team: "red", role: "spymaster" });
  const b = await call(store, "POST", "/api/join", { code, name: "Ben", team: "red", role: "operative" });
  const c = await call(store, "POST", "/api/join", { code, name: "Cy", team: "blue", role: "spymaster" });
  const d = await call(store, "POST", "/api/join", { code, name: "Di", team: "blue", role: "operative" });
  assert.ok([a, b, c, d].every((x) => x.status === 200));
  const started = await call(store, "POST", "/api/action", { code, player: board.playerId, type: "start" });
  assert.equal(started.status, 200);
  assert.ok(started.state.board.every((card) => card.color === null));

  const no = await call(store, "POST", "/api/create", { name: "Ann", team: "red", role: "spymaster", noBoard: true });
  assert.equal(no.status, 200);
  assert.equal(no.state.settings.noBoard, true);
  const bad = await call(store, "POST", "/api/join", { code: no.code, name: "Pad", role: "board" });
  assert.equal(bad.status, 400);
  const both = await call(store, "POST", "/api/create", { name: "X", role: "board", noBoard: true });
  assert.equal(both.status, 400);
});
