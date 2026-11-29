# Codenames for phones and iPads

A multiplayer Codenames game you can deploy to Netlify with no build step. Play on one shared phone, or on everyone's own phone or iPad using a 4 letter room code.

## What is included

```
public/                    the website (plain HTML, CSS, JS, nothing to build)
  index.html
  style.css
  app.js                   lobby, board, banner, bomb animation, polling
netlify/functions/
  api.js                   the one Netlify Function that serves /api/*
  lib/game.js              all game rules (pure functions, unit tested)
  lib/handler.js           request routing and Netlify Blobs read/write with retry
  lib/words.js             the built-in word list (about 1,270 family-safe words)
test/                      node tests for the rules and the API handler
netlify.toml               publish folder and functions folder
package.json               lists @netlify/blobs so Netlify installs it automatically
```

## How to play

1. Open the site. Pick **Play on one phone**, or create a room. When you create or join a room, pick **Red**, **Blue**, or **Board**, plus a seat (spymaster or operative) if you picked a team. You can also tick **No shared board**.
2. Each team needs one spymaster and at least one operative. Tap **Start game**.
3. On a team phone, the screen border and the big banner glow in the active team's color ("Blue team's turn"). Turn, clue and scores show on every phone.
4. The spymaster sends a one-word clue and a number. The team gets number + 1 guesses.
5. Operatives tap cards. A correct card keeps the turn going. A neutral or opponent card ends the turn. The assassin ends the game with a bomb explosion and the other team wins.
6. **Save / End turn** lets operatives stop early and bank their remaining guesses (they need at least one guess first, as in the real game).
7. A team wins when all of its cards are revealed. Cards left per team, the current clue, whose turn it is and a game log are always on screen. **New game** is in the footer.

Starting team is random and gets 9 cards, the other team gets 8, plus 7 neutral and 1 assassin.

### Shared board (an iPad on the table)

Pick **Board** when you create or join a room, usually on an iPad left in the middle of the table. That device shows only the word grid. Revealed cards take on their color after a guess. There is no glowing border, no "Blue team's turn" banner, and no spymaster key or clue controls. The current clue and the cards left per team still appear, quietly, so the table can follow along. Players guess and give clues on their phones. Only one device can be the board.

### No shared board

Tick **No shared board** when you create the room if you do not want a table device at all. Every player, operatives and spymasters included, plays fully on their own phone with their own view: operatives tap cards to guess, spymasters see the key and send clues, and every phone shows whose turn it is, the current clue, and the score. Nobody can join that room as Board.

### One phone mode

Tap **Play on one phone**. One device runs both teams. The key is hidden by default. The spymaster taps **Show key**, gives the clue, taps **Hide key**, and passes the phone to the operatives. Nobody else can join a one-phone room.

### Spymaster toggle on shared devices

In a normal room, a spymaster can hide and show the key on their own screen (useful on a shared iPad). Seats can be changed in the lobby between games. The server only ever sends the key to spymasters, so operatives cannot peek by editing the page.

### Operative visibility rule (room setting)

Leo asked that operatives see only their own team's words highlighted. That is a room setting called **Operatives see their own team's words**. It is **off by default**, which is classic Codenames: operatives see no colors until a card is revealed. With it on, operatives see their own team's unrevealed cards highlighted and everything else blank, which makes the game much easier because the clue stops mattering. Turn it on in the lobby.

## Local development

```
npm install
npx netlify dev
```

Open http://localhost:8888. Netlify Dev runs the function and a local Blobs store, so rooms work offline. Open the site in two browser windows (use a private window for the second so it gets its own player) to test multiplayer.

Run the tests (Node 18 or newer, no extra setup):

```
npm test
```

## Deploy

Do not use Netlify Drop (the drag-and-drop page). Drop only uploads the static files in `public`. It does not deploy Netlify Functions, and it does not give you Netlify Blobs. Rooms, joins, clues and guesses all go through `/api/*`, which is a Function that stores room state in Blobs. Without that backend, the site cannot create a room or sync phones. There is no Drop-only workaround that keeps multiplayer working. Use one of the two options below, which both deploy Functions.

### Option A: GitHub plus Netlify (recommended)

1. Create a new GitHub repo and push this folder to it.
2. In Netlify choose **Add new site, Import an existing project**, and pick the repo.
3. Leave the build command empty. The publish directory (`public`) and functions directory come from `netlify.toml`. Click **Deploy**.

### Option B: Netlify CLI

```
npm install
npx netlify login
npx netlify deploy --prod
```

The first run asks you to create or link a site. Use `public` as the publish folder if asked.

Netlify Blobs needs no setup. It is enabled on every site automatically.

## How it works

- The server is the referee. Every action (clue, guess, end turn, seat change) is validated for role, turn and rules. A clue must be one word with no spaces, letters only, and not a word still on the board.
- Room state is one JSON blob per room in Netlify Blobs. Each write uses an ETag check. If two people act at the same instant, the later one automatically re-reads and retries.
- Browsers poll `/api/state` about every 1.5 seconds. If nothing changed the server answers with a tiny `unchanged` reply.
- Operatives never receive unrevealed card colors from the server (unless the room setting above is on).

## Changing the word list

Edit `netlify/functions/lib/words.js`. It is a plain array of single words. Any list with at least 25 unique words works. You can swap in themed packs or load a different file.

## Open decisions

- **Word list source and custom packs.** The built-in list is generic. Options: keep it, add themed packs (college, movies, food), or let each room paste its own words.
- **Clue strictness.** Today clues must be one word, letters only, and not an unrevealed board word. The optional **Strict clues** room setting also blocks clues that contain or sit inside a board word. The game cannot check meaning, so "it sounds like" cheating is up to the players.
- **Operative visibility.** Classic (default) or easy mode, as described above. You could also make easy mode the default for casual groups.
- **Polling versus a realtime service.** Polling is simple and free of extra accounts, and about 1.5 seconds of delay feels fine for this game. Ably or Supabase Realtime would make updates instant and cut function calls, at the cost of another service and key.
- **Room expiry.** Rooms are treated as gone after 24 hours without an action, and old rooms are cleaned up when someone creates a new one. A scheduled function could clean up on a timer instead.
- **Extras you may want.** Timers, a turn clock, a score across games, a "unlimited" clue number (0), sound effects, and player presence (who is online).
