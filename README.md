# Codenames for phones and a shared board

A multiplayer Codenames game you can deploy to Netlify with no build step. Three devices share a 4 letter room code: a red codemaster phone, a blue codemaster phone, and a shared board on an iPad or TV.

## What is included

```
public/                    the website (plain HTML, CSS, JS, nothing to build)
  index.html
  style.css
  app.js                   home, lobby, board, codemaster view, bomb animation, polling
netlify/functions/
  api.js                   the one Netlify Function that serves /api/*
  lib/game.js              all game rules (pure functions, unit tested)
  lib/handler.js           request routing and Netlify Blobs read/write with retry
  lib/words.js             the built-in word list (1,277 family-safe words)
test/                      node tests for the rules and the API handler
netlify.toml               publish folder and functions folder
package.json               lists @netlify/blobs so Netlify installs it automatically
```

## How to play

1. Open the site. A name is optional. The opening screen has two choices: **Create room** and **Join room**.
2. **Create room.** Pick **Red** or **Blue**. You are that team's codemaster. Share the room code.
3. **Join room.** Enter the code, then either **Join as codemaster** or tap **I'm the board**. Joining as codemaster gives you the other color automatically. There is one red codemaster, one blue codemaster, and one board.
4. The lobby shows who is in. **Start** turns on only when all three devices have joined. Any of them can press it.
5. The starting team is random and gets 9 cards. The other team gets 8, plus 7 neutral cards and 1 assassin.
6. Codemaster phones show the full key (every color, including the assassin), whose turn it is, and the scores. The screen border and the banner glow in the active team's color. On your team's turn you send a one-word clue and a number. You do not guess.
7. The board shows the 25 words, the same glow and banner, the current clue and number, and the scores. Players tap cards on the board to guess during that team's turn. A correct card keeps the turn going. The team gets number + 1 guesses. A neutral or opponent card ends the turn. **Save / End turn** ends the turn early after at least one guess. Revealed cards show their color. The board never shows a color for a card that is still hidden.
8. The assassin ends the game with the bomb explosion, and the other team wins. A team also wins when all of its cards are revealed. Cards left per team, the current clue, whose turn it is, and a game log stay on screen. **New game** is in the footer.

## Local development

```
npm install
npx netlify dev
```

Open http://localhost:8888. Netlify Dev runs the function and a local Blobs store, so rooms work offline. Open the site in three browser windows (use private windows so each one gets its own player): one creates the room, one joins as the other codemaster, and one taps **I'm the board**.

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

Pushes to `main` deploy to production.

### Option B: Netlify CLI

```
npm install
npx netlify login
npx netlify deploy --prod
```

The first run asks you to create or link a site. Use `public` as the publish folder if asked.

Netlify Blobs needs no setup. It is enabled on every site automatically.

## How it works

- The server is the referee. Every clue, guess, and end turn is checked for the right seat and the right turn. A clue must be one word with no spaces, letters only, and not a word still on the board. The number is from 1 to 9, and the team gets that many guesses plus one.
- Room state is one JSON blob per room in Netlify Blobs. Each write uses an ETag check. If two people act at the same instant, the later one automatically re-reads and retries.
- Browsers poll `/api/state` about every 1.5 seconds. If nothing changed the server answers with a tiny `unchanged` reply.
- The board never receives the color of an unrevealed card, including after the game ends. Codemaster phones receive the full key, so the board cannot be made to reveal it by editing the page.

## Changing the word list

Edit `netlify/functions/lib/words.js`. It is a plain array of single words. The built-in list has 1,277 words. Any list with at least 25 unique words works. You can swap in themed packs or load a different file.

## Open decisions

- **Word list source and custom packs.** The built-in list is generic. Options: keep it, add themed packs (college, movies, food), or let each room paste its own words.
- **Clue meaning.** The game checks that a clue is one word and not a word still on the board. It cannot check meaning, so "it sounds like" cheating is up to the players.
- **Polling versus a realtime service.** Polling is simple and free of extra accounts, and about 1.5 seconds of delay feels fine for this game. Ably or Supabase Realtime would make updates instant and cut function calls, at the cost of another service and key.
- **Room expiry.** Rooms are treated as gone after 24 hours without an action, and old rooms are cleaned up when someone creates a new one. A scheduled function could clean up on a timer instead.
- **Extras you may want.** Timers, a turn clock, a score across games, sound effects, and player presence (who is online).
