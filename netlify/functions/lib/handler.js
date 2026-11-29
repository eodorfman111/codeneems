// HTTP-style request handler. It takes a standard Request and a "store" object, and returns a Response.
// The store is Netlify Blobs in production and an in-memory fake in tests (same small interface).

import * as game from "./game.js";

const { GameError } = game;
const ROOM_TTL_MS = 24 * 60 * 60 * 1000; // rooms idle for 24 hours are treated as gone
const CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ"; // no I, L or O to avoid mixups
const MAX_RETRIES = 6;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" }
  });

const fail = (message, status = 400) => json({ error: message }, status);

const key = (code) => `room-${code}`;
const normCode = (c) => String(c ?? "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);

function makeCode() {
  let s = "";
  for (let i = 0; i < 4; i++) s += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
  return s;
}

const expired = (room, now) => now - room.updatedAt > ROOM_TTL_MS;

// Best-effort cleanup of old rooms. Runs when a room is created. Never throws.
async function sweep(store, now) {
  try {
    const { blobs } = await store.list({ prefix: "room-" });
    for (const b of blobs.slice(0, 25)) {
      const room = await store.get(b.key, { type: "json" });
      if (room && expired(room, now)) await store.delete(b.key);
    }
  } catch {
    /* ignore */
  }
}

// Read-modify-write with optimistic concurrency (ETag). If two people act at the same moment,
// the loser re-reads the fresh room and re-applies its action.
async function mutate(store, code, fn, now = Date.now()) {
  for (let i = 0; i < MAX_RETRIES; i++) {
    const entry = await store.getWithMetadata(key(code), { type: "json" });
    if (!entry || expired(entry.data, now)) throw new GameError("Room not found. Check the code.", 404);
    const room = entry.data;
    const result = fn(room);
    room.version++;
    room.updatedAt = now;
    const w = await store.setJSON(key(code), room, { onlyIfMatch: entry.etag });
    if (w.modified) return { room, result };
  }
  throw new GameError("The room is busy. Please try again.", 409);
}

async function create(store, body, now) {
  await sweep(store, now);
  const playerId = crypto.randomUUID();
  for (let i = 0; i < 20; i++) {
    const code = makeCode();
    const room = game.newRoom(code, now);
    if (body.singleDevice) game.addTablePlayer(room, playerId);
    else {
      if (body.noBoard && body.role === "board") {
        throw new GameError("Pick red or blue. A no-board room has no shared iPad.");
      }
      if (body.noBoard) room.settings.noBoard = true;
      game.addPlayer(room, { id: playerId, name: body.name, team: body.team, role: body.role });
    }
    const w = await store.setJSON(key(code), room, { onlyIfNew: true });
    if (w.modified) return json({ code, playerId, state: game.viewFor(room, playerId) });
  }
  return fail("Could not create a room. Try again.", 500);
}

async function join(store, body, now) {
  const code = normCode(body.code);
  if (code.length !== 4) return fail("Room codes are 4 letters.");
  const playerId = crypto.randomUUID();
  const { room } = await mutate(store, code, (room) => {
    game.addPlayer(room, { id: playerId, name: body.name, team: body.team, role: body.role });
  }, now);
  return json({ code, playerId, state: game.viewFor(room, playerId) });
}

async function state(store, url, now) {
  const code = normCode(url.searchParams.get("code"));
  const playerId = url.searchParams.get("player") || "";
  const since = Number(url.searchParams.get("since"));
  const room = await store.get(key(code), { type: "json" });
  if (!room || expired(room, now)) return fail("Room not found.", 404);
  if (!game.findPlayer(room, playerId)) return fail("You are not in this room.", 403);
  if (since === room.version) return json({ unchanged: true, version: room.version });
  return json({ state: game.viewFor(room, playerId) });
}

async function action(store, body, now) {
  const code = normCode(body.code);
  const pid = String(body.player ?? "");
  let left = false;
  const { room } = await mutate(store, code, (room) => {
    switch (body.type) {
      case "profile": return game.setProfile(room, pid, { team: body.team, role: body.role });
      case "settings": return game.setSettings(room, pid, body.settings || {});
      case "start": return game.startGame(room, pid, Math.random, undefined, Boolean(body.force));
      case "clue": return game.giveClue(room, pid, body.word, body.number);
      case "guess": return game.guess(room, pid, body.index);
      case "endTurn": return game.passTurn(room, pid);
      case "lobby": return game.backToLobby(room, pid);
      case "leave": left = true; return game.removePlayer(room, pid);
      default: throw new GameError("Unknown action.");
    }
  }, now);
  return json({ state: left ? null : game.viewFor(room, pid) });
}

export async function handle(req, store, now = Date.now()) {
  try {
    const url = new URL(req.url);
    const route = url.pathname.replace(/\/+$/, "").split("/").pop();
    if (req.method === "GET" && route === "state") return await state(store, url, now);
    if (req.method !== "POST") return fail("Not found.", 404);
    const body = await req.json().catch(() => ({}));
    if (route === "create") return await create(store, body, now);
    if (route === "join") return await join(store, body, now);
    if (route === "action") return await action(store, body, now);
    return fail("Not found.", 404);
  } catch (err) {
    if (err instanceof GameError) return fail(err.message, err.status);
    console.error(err);
    return fail("Something went wrong on the server.", 500);
  }
}
