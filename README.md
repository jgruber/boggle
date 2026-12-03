# Boggle — web edition

A multi-screen web port of the classic word-finder game Boggle.
One small Node.js + Socket.IO server; the different "screens" (big board,
host controls, each player's phone) are separate URLs that all sync in
real time. Player word guesses are validated against an ~80k-word
English dictionary on the server, so a legal word is accepted in
milliseconds.

## Screens

| Role           | URL                                  | Who opens it                                               |
| -------------- | ------------------------------------ | ---------------------------------------------------------- |
| Landing        | `/`                                  | Anybody — pick a role                                      |
| Main board     | `/board.html`                        | TV / projector / shared display                            |
| Host           | `/host.html`                         | Game host (laptop or tablet)                               |
| Player         | `/player.html?slot=N`                | Each player on their phone (via QR code from the board)    |

All pages read `?room=ABCD` from the URL and default to room `BOGGLE`.
Everyone in the same room sees the same game state.

## Rooms and passphrases

Every room is passphrase-protected. New rooms are created from the landing
page by typing a room name plus a passphrase; join flows ask for the
passphrase (and remember it in `localStorage`). The main board bakes the
passphrase into the player QR codes so phones don't have to type it.

The default room `BOGGLE` is pre-created at boot. Its passphrase is
`boggle` by default, overridable by the `BOGGLE_DEFAULT_PASSPHRASE`
environment variable.

## Rules

- Classic 4×4 Boggle board, generated at the start of each round from the
  standard 16 Boggle dice. The face that reads "Qu" is rendered as a
  single tile and counts as the two letters Q + U for scoring.
- Words must be at least **3 letters**, in the dictionary, and formable
  by a path of **adjacent** cells (horizontally, vertically, diagonally)
  that never reuses a cell.
- Scoring (per word):

  | Letters | Points |
  | ------- | ------ |
  | 3–4     | 1      |
  | 5       | 2      |
  | 6       | 3      |
  | 7       | 5      |
  | 8+      | 11     |

- Each round runs for a host-chosen number of seconds (default 180).
  A pie-chart timer on the main board shows the time remaining.
- At the end of each round the main board displays the winner and their
  full word list for the other players to compare against.
- The host picks how many rounds a game has; the winner of the game is
  the player with the highest cumulative total score across all rounds.

## Run

### Local (Node)

```bash
npm install
npm start           # http://localhost:3000
PORT=8080 npm start # different port
```

To exercise the end-to-end flow headlessly:

```bash
npm run smoke
```

### Docker / Docker Compose

```bash
docker compose up -d --build   # http://localhost:3000
docker compose logs -f
docker compose down
```

## Game flow

1. **Host** opens `/host.html` and picks the number of players (2–8),
   the number of rounds, and seconds per round.
2. **Main board** (`/board.html`) shows a QR code per player slot.
3. Each **player** scans their slot's QR → lands on `/player.html?slot=N`,
   types a name, taps **Ready**.
4. Host taps **Start round**. The board shuffles the dice, places them
   on the 4×4 grid, and starts the pie-chart countdown.
5. Each player's phone shows a smaller copy of the grid plus an input
   field and a running list of words they've found. Each guess is
   validated live.
6. When the timer hits zero the board displays the round winner and
   their words. Players can compare against their own lists.
7. Host taps **Start round** again for the next round, or **End game**
   to finish early.

## Internals

- `server.js` — Express + Socket.IO, in-memory rooms, dictionary load,
  Boggle-dice board generator, DFS path validation.
- `data/words.txt` — ~80k lowercase English words loaded at boot into a
  `Set` for O(1) membership checks.
- `public/` — static HTML/CSS/JS for each role.
- `test/smoke.js` — headless end-to-end test.
