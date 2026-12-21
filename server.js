/*
 * Boggle — web multi-screen server
 *
 * Architecture
 * ------------
 * One Express HTTP server + Socket.IO. Game state lives in memory per "room"
 * (identified by an uppercase code). Any client joins with { code, role } and
 * receives the full room state on every change. Dictionary (~80k lowercase
 * English words) is loaded once at boot into a Set.
 *
 * Roles:
 *   board   — main display (letter grid, pie-chart timer, scoreboard, winner)
 *   host    — control screen (set rounds, start/stop rounds)
 *   player  — per-player device (smaller grid, word entry, their word list)
 */

const path = require('path');
const fs = require('fs');
const http = require('http');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DEFAULT_ROOM = 'BOGGLE';
// The default room is pre-created on boot and always available. Its passphrase
// comes from BOGGLE_DEFAULT_PASSPHRASE or falls back to 'boggle'. Every other
// room must be created explicitly via POST /api/rooms with a passphrase.
const DEFAULT_PASSPHRASE = process.env.BOGGLE_DEFAULT_PASSPHRASE || 'boggle';
const WORDS_FILE = process.env.WORDS_FILE || path.join(__dirname, 'data', 'words.txt');
const MAX_PLAYERS = 8;
const MIN_WORD_LEN = 3;
const DEFAULT_ROUND_SECONDS = 180;
const DEFAULT_TOTAL_ROUNDS = 5;
const LONGEST_WORD_BONUS = 1;

// ---------- dictionary ----------
// Loaded once at boot. Keys are lowercase a-z strings, length >= 3.
let DICTIONARY = new Set();
(function loadDictionary() {
  try {
    const raw = fs.readFileSync(WORDS_FILE, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const w = line.trim().toLowerCase();
      if (w.length >= MIN_WORD_LEN && /^[a-z]+$/.test(w)) DICTIONARY.add(w);
    }
    console.log(`[boggle] loaded ${DICTIONARY.size} words from ${WORDS_FILE}`);
  } catch (e) {
    console.warn(`[boggle] WARNING: could not load dictionary from ${WORDS_FILE}: ${e.message}`);
    console.warn('[boggle] every word guess will be rejected until a wordlist is provided.');
  }
})();

// ---------- dictionary trie (for the board solver) ----------
// Node: { ch: { ... }, w: '<word>' | undefined }. Only lowercase a-z; words
// shorter than MIN_WORD_LEN are skipped (they can't score anyway).
const TRIE_ROOT = (() => {
  const root = {};
  for (const w of DICTIONARY) {
    let n = root;
    for (let i = 0; i < w.length; i++) {
      const c = w.charCodeAt(i) - 97; // 'a'
      if (c < 0 || c > 25) { n = null; break; }
      if (!n[c]) n[c] = {};
      n = n[c];
    }
    if (n) n.w = w;
  }
  return root;
})();

// Enumerate every dictionary word on `grid` (cells are 'A'..'Z' or 'Qu').
// Returns { words: Set<string>, score: number } — score is the sum of
// scoreForWord() over the distinct findable words. A 'Qu' cell consumes
// two trie steps (q then u) in one hop, matching how real Boggle plays.
function solveBoard(grid) {
  const n = GRID_SIZE;
  const letters = new Array(n * n);      // lowercase string per cell
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      letters[r * n + c] = grid[r][c].toLowerCase();
    }
  }
  // Precompute neighbours as flat indices.
  const nbrs = new Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const r = (i / n) | 0, c = i % n;
    const list = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (nr >= 0 && nr < n && nc >= 0 && nc < n) list.push(nr * n + nc);
      }
    }
    nbrs[i] = list;
  }
  const found = new Set();
  const used = new Array(n * n).fill(false);
  function step(idx, node) {
    const s = letters[idx];
    let next = node;
    for (let i = 0; i < s.length; i++) {
      next = next[s.charCodeAt(i) - 97];
      if (!next) return;
    }
    if (next.w) found.add(next.w);
    used[idx] = true;
    const list = nbrs[idx];
    for (let k = 0; k < list.length; k++) {
      const j = list[k];
      if (!used[j]) step(j, next);
    }
    used[idx] = false;
  }
  for (let i = 0; i < n * n; i++) step(i, TRIE_ROOT);
  let score = 0;
  for (const w of found) score += scoreForWord(w);
  return { words: found, score };
}

// ---------- Boggle dice ----------
// The classic "new" Boggle 16-dice set. Each die has 6 faces; one face of one
// die is "Qu", which we store as a single string in the face array and render
// as a single tile. Scoring counts Qu as 2 letters (Q + U).
const DICE = [
  ['A','A','E','E','G','N'],
  ['A','B','B','J','O','O'],
  ['A','C','H','O','P','S'],
  ['A','F','F','K','P','S'],
  ['A','O','O','T','T','W'],
  ['C','I','M','O','T','U'],
  ['D','E','I','L','R','X'],
  ['D','E','L','R','V','Y'],
  ['D','I','S','T','T','Y'],
  ['E','E','G','H','N','W'],
  ['E','E','I','N','S','U'],
  ['E','H','R','T','V','W'],
  ['E','I','O','S','S','T'],
  ['E','L','R','T','T','Y'],
  ['H','I','M','N','U','Qu'],
  ['H','L','N','N','R','Z'],
];
const GRID_SIZE = 4;

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// Return a fresh 4x4 grid of letters. Each die goes to one cell (shuffled),
// one face up (random). Cells are "A", "B", ..., or "Qu".
function rollBoard() {
  const diceOrder = shuffle(DICE.slice());
  const grid = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    grid.push([]);
    for (let c = 0; c < GRID_SIZE; c++) {
      const die = diceOrder[r * GRID_SIZE + c];
      grid[r].push(die[Math.floor(Math.random() * die.length)]);
    }
  }
  return grid;
}

// ---------- scoring ----------
function scoreForWord(word) {
  // The 'Qu' face counts as two letters for scoring purposes; the word itself
  // is already a plain string of letters by this point (the player typed it).
  const n = word.length;
  if (n < MIN_WORD_LEN) return 0;
  if (n <= 4) return 1;
  if (n === 5) return 2;
  if (n === 6) return 3;
  if (n === 7) return 5;
  return 11;
}

// ---------- path validation ----------
// Can `word` (uppercase A-Z) be traced on `grid` (cells are "A".."Z" or "QU")
// via adjacent (incl. diagonal) steps, never reusing a cell?
// grid cells containing "Qu" consume TWO characters of the word at once.
function isOnBoard(word, grid) {
  const W = word.toUpperCase();
  const flat = [];
  for (let r = 0; r < GRID_SIZE; r++) {
    for (let c = 0; c < GRID_SIZE; c++) {
      flat.push({ r, c, s: grid[r][c].toUpperCase() });
    }
  }
  const used = new Array(flat.length).fill(false);
  function neighbors(idx) {
    const { r, c } = flat[idx];
    const out = [];
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (nr < 0 || nr >= GRID_SIZE || nc < 0 || nc >= GRID_SIZE) continue;
        out.push(nr * GRID_SIZE + nc);
      }
    }
    return out;
  }
  function dfs(idx, wi) {
    if (wi >= W.length) return true;
    used[idx] = true;
    const s = flat[idx].s;
    let advance;
    if (W.startsWith(s, wi)) advance = s.length;
    else { used[idx] = false; return false; }
    if (wi + advance === W.length) { used[idx] = false; return true; }
    for (const n of neighbors(idx)) {
      if (!used[n] && dfs(n, wi + advance)) { used[idx] = false; return true; }
    }
    used[idx] = false;
    return false;
  }
  for (let i = 0; i < flat.length; i++) {
    const s = flat[i].s;
    if (W.startsWith(s, 0) && dfs(i, 0)) return true;
  }
  return false;
}

// ---------- room state ----------
const rooms = new Map();

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({
    slot: i,
    name: '',
    joined: false,
    ready: false,
    roundScore: 0,
    totalScore: 0,
    roundWords: [],   // [{ word, points }]
    pastRounds: [],   // [[{ word, points }], ...] one entry per finished round
  }));
}

function newRoom(code) {
  const room = {
    code,
    passphrase: DEFAULT_PASSPHRASE, // POST /api/rooms overrides this
    // lobby | playing | between | over
    phase: 'lobby',
    numPlayers: 3,
    players: makePlayers(3),
    totalRounds: DEFAULT_TOTAL_ROUNDS,
    roundNum: 0,                  // 0 before first round
    roundSeconds: DEFAULT_ROUND_SECONDS,
    grid: null,                   // 4x4 of strings (A..Z or 'Qu')
    roundEndsAt: null,            // ms epoch while phase==='playing'
    roundTimerId: null,           // not serialized
    lastRound: null,              // { winnerSlot, results: [{slot, name, roundScore, words}] }
    message: null,                // transient banner
    winner: null,                 // when phase==='over'
  };
  rooms.set(code, room);
  return room;
}

function getRoom(code) {
  const c = (code || DEFAULT_ROOM).toUpperCase();
  return rooms.get(c) || newRoom(c);
}

function sanitizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
}

function connectedSlotsFor(room) {
  // Which player slots currently have at least one live player socket in the
  // room. Used to label "Ready" only when a player is actually reachable —
  // stale ready-flags from closed tabs don't linger on the board.
  const out = new Set();
  const sockets = io && io.sockets && io.sockets.adapter.rooms.get(room.code);
  if (!sockets) return out;
  for (const sid of sockets) {
    const s = io.sockets.sockets.get(sid);
    if (!s) continue;
    if (s.data && s.data.role === 'player' && typeof s.data.slot === 'number') {
      out.add(s.data.slot);
    }
  }
  return out;
}

function publicState(room, viewerSlot /* number|null */) {
  // Player word lists during live play are private per-player: each phone sees
  // only its own `roundWords`. The board and the host see nothing but counts
  // and scores. At the end of a round everything in `lastRound` becomes public.
  const connected = connectedSlotsFor(room);
  const players = room.players.map((p, i) => {
    const base = {
      slot: p.slot,
      name: p.name,
      joined: p.joined,
      ready: p.ready,
      connected: connected.has(p.slot),
      roundScore: p.roundScore,
      totalScore: p.totalScore,
      wordCount: p.roundWords.length,
    };
    if (viewerSlot === i) base.roundWords = p.roundWords.slice();
    return base;
  });
  return {
    code: room.code,
    phase: room.phase,
    hasPassphrase: !!room.passphrase,
    numPlayers: room.numPlayers,
    players,
    totalRounds: room.totalRounds,
    roundNum: room.roundNum,
    roundSeconds: room.roundSeconds,
    grid: room.grid,
    roundEndsAt: room.roundEndsAt,
    lastRound: room.lastRound,
    // Board solution: expose counts while the round runs so players see
    // "found N / M possible"; hold back the actual word list so the solver
    // isn't a cheat sheet. The full list flows through lastRound (below)
    // once the round ends.
    boardSolution: room.boardSolution
      ? { wordCount: room.boardSolution.wordCount, maxScore: room.boardSolution.maxScore }
      : null,
    message: room.message,
    winner: room.winner,
    config: { minWordLen: MIN_WORD_LEN, gridSize: GRID_SIZE },
  };
}

// ---------- express + sockets ----------
const app = express();
app.use(express.json());

// Cache-bust /js/*.js and /css/*.css references in served .html pages. A stable
// version string per process restart is enough — Portainer pulls a new image on
// deploy, the container restarts, the string changes, browsers refetch.
const ASSET_VERSION = String(Date.now());
app.use((req, res, next) => {
  if (!req.path.endsWith('.html') && req.path !== '/') return next();
  const filePath = req.path === '/'
    ? path.join(__dirname, 'public', 'index.html')
    : path.join(__dirname, 'public', req.path.slice(1));
  fs.readFile(filePath, 'utf8', (err, body) => {
    if (err) return next();
    const out = body
      .replace(/(<script\s+src="\/(?:js|room-client|lan-peer|socket\.io)\/[^"?]+)"/g,
        (m, p1) => `${p1}?v=${ASSET_VERSION}"`)
      .replace(/(<link\s+rel="stylesheet"\s+href="\/css\/[^"?]+)"/g,
        (m, p1) => `${p1}?v=${ASSET_VERSION}"`);
    res.type('html').send(out);
  });
});

app.use('/room-client', express.static(path.join(__dirname, 'node_modules/room-client-node/browser')));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/qr', async (req, res) => {
  const data = String(req.query.data || '');
  if (!data) return res.status(400).end('missing data');
  try {
    res.type('png');
    const buf = await QRCode.toBuffer(data, { width: 320, margin: 1, errorCorrectionLevel: 'M' });
    res.send(buf);
  } catch (e) {
    res.status(500).end(String(e));
  }
});

app.get('/healthz', (req, res) =>
  res.json({ ok: true, rooms: [...rooms.keys()], dictionarySize: DICTIONARY.size }));

// For the landing page: list rooms that currently exist.
app.get('/api/rooms', (req, res) => {
  const list = [...rooms.values()].map((r) => ({
    code: r.code,
    phase: r.phase,
    numPlayers: r.numPlayers,
    playersJoined: r.players.slice(0, r.numPlayers).filter((p) => p.joined).length,
    round: r.roundNum,
    totalRounds: r.totalRounds,
    hasPassphrase: !!r.passphrase,
  }));
  list.sort((a, b) => a.code.localeCompare(b.code));
  res.json({ rooms: list });
});

// Create a new room with a passphrase. Humans only — this is the only way new
// rooms come into existence other than the default-room bootstrap. Joins no
// longer auto-create rooms.
app.post('/api/rooms', (req, res) => {
  const code = sanitizeCode(req.body && req.body.code);
  const passphrase = String((req.body && req.body.passphrase) || '').trim().slice(0, 64);
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (!passphrase) return res.status(400).json({ ok: false, error: 'passphrase_required' });
  if (rooms.has(code)) return res.status(409).json({ ok: false, error: 'already_exists' });
  const room = newRoom(code);
  room.passphrase = passphrase;
  res.json({ ok: true, code });
});

// Delete a room. Requires the current passphrase. The default room is
// protected because it's the always-available fallback.
app.delete('/api/rooms/:code', (req, res) => {
  const code = sanitizeCode(req.params.code);
  const passphrase = String((req.body && req.body.passphrase) || req.headers['x-passphrase'] || '');
  if (!code) return res.status(400).json({ ok: false, error: 'code_required' });
  if (code === DEFAULT_ROOM) return res.status(400).json({ ok: false, error: 'cannot_delete_default_room' });
  const room = rooms.get(code);
  if (!room) return res.status(404).json({ ok: false, error: 'not_found' });
  if (room.passphrase !== passphrase) return res.status(403).json({ ok: false, error: 'passphrase_required' });
  clearRoundTimer(room);
  io.to(code).emit('room_deleted', { code });
  io.in(code).disconnectSockets(true);
  rooms.delete(code);
  res.json({ ok: true });
});

const server = http.createServer(app);
const io = new Server(server);

// Broadcast — each socket in the room gets its own personalized state. During
// play, a player sees only their own word list in `players[me].roundWords`.
function broadcast(room) {
  const sockets = io.sockets.adapter.rooms.get(room.code);
  if (!sockets) return;
  for (const sid of sockets) {
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    const slot = typeof sock.data.slot === 'number' ? sock.data.slot : null;
    sock.emit('state', publicState(room, slot));
  }
}

function setMsg(room, msg, ttlMs = 3000) {
  room.message = msg;
  broadcast(room);
  if (!msg) return;
  setTimeout(() => {
    if (room.message === msg) {
      room.message = null;
      broadcast(room);
    }
  }, ttlMs);
}

function clearRoundTimer(room) {
  if (room.roundTimerId) {
    clearTimeout(room.roundTimerId);
    room.roundTimerId = null;
  }
}

function startRound(room) {
  clearRoundTimer(room);
  room.phase = 'playing';
  room.roundNum = Math.min(room.totalRounds, (room.roundNum || 0) + 1);
  room.grid = rollBoard();
  // Solve the board up front so the UI can show "found N / M possible" and the
  // between-round recap can list every missable word. Kept server-side only
  // during play — the public state only ships counts until the round ends.
  const sol = solveBoard(room.grid);
  room.boardSolution = { words: [...sol.words], wordCount: sol.words.size, maxScore: sol.score };
  room.lastRound = null;
  // Reset per-round state for every player.
  for (const p of room.players) {
    p.roundScore = 0;
    p.roundWords = [];
  }
  const ms = Math.max(5, room.roundSeconds) * 1000;
  room.roundEndsAt = Date.now() + ms;
  room.roundTimerId = setTimeout(() => endRound(room), ms);
  broadcast(room);
}

function endRound(room) {
  clearRoundTimer(room);
  if (room.phase !== 'playing') return;
  room.roundEndsAt = null;
  const active = room.players.slice(0, room.numPlayers);

  // Build word -> Set(slots who found it). The categorization below is derived
  // from this, as is the longest-word bonus.
  const wordFinders = new Map();
  for (const p of active) {
    for (const { word } of p.roundWords) {
      if (!wordFinders.has(word)) wordFinders.set(word, new Set());
      wordFinders.get(word).add(p.slot);
    }
  }

  // Longest word(s). A tie awards the bonus to every player who found a word
  // of that max length — nobody who typed the longest word misses out.
  let maxLen = 0;
  for (const w of wordFinders.keys()) if (w.length > maxLen) maxLen = w.length;
  const longestWords = [...wordFinders.keys()].filter((w) => w.length === maxLen).sort();
  const longestBonusSlots = new Set();
  for (const w of longestWords) for (const s of wordFinders.get(w)) longestBonusSlots.add(s);
  // Apply the bonus BEFORE the round-score snapshot so results[].roundScore
  // already reflects it, and so the end-of-round winner can be the player that
  // the bonus tips over the top.
  if (maxLen > 0) {
    for (const slot of longestBonusSlots) {
      const p = room.players[slot];
      if (p) p.roundScore += LONGEST_WORD_BONUS;
    }
  }

  // Per-player categorization:
  //   common = my words that someone else also found
  //   unique = my words nobody else found
  //   missed = words I didn't find that at least one other player did
  const results = active.map((p) => {
    const mine = new Set(p.roundWords.map((w) => w.word));
    const common = [], unique = [], missed = [];
    for (const [word, finders] of wordFinders) {
      const points = scoreForWord(word);
      if (mine.has(word)) {
        if (finders.size >= 2) common.push({ word, points });
        else unique.push({ word, points });
      } else {
        // foundBy is the slots that got this word. Carried for UI annotation
        // if a client wants it; the player phone currently just shows the word.
        missed.push({ word, points, foundBy: [...finders].sort() });
      }
    }
    const byPtsThenWord = (a, b) => (b.points - a.points) || a.word.localeCompare(b.word);
    common.sort(byPtsThenWord);
    unique.sort(byPtsThenWord);
    missed.sort(byPtsThenWord);
    return {
      slot: p.slot,
      name: p.name || `Player ${p.slot + 1}`,
      roundScore: p.roundScore,            // includes longest bonus
      wordCount: p.roundWords.length,
      commonCount: common.length,
      uniqueCount: unique.length,
      missedCount: missed.length,
      words: p.roundWords.slice(),
      common, unique, missed,
      longestBonus: longestBonusSlots.has(p.slot) ? LONGEST_WORD_BONUS : 0,
    };
  });

  // Winner = highest post-bonus roundScore (ties → lowest slot).
  let winnerSlot = 0;
  for (let i = 1; i < results.length; i++) {
    if (results[i].roundScore > results[winnerSlot].roundScore) winnerSlot = i;
  }

  // Words no one found — the "nobody got these" column in the recap. Pulled
  // from the solver's full set minus every word anyone played.
  const nobodyGot = [];
  if (room.boardSolution) {
    for (const w of room.boardSolution.words) {
      if (!wordFinders.has(w)) nobodyGot.push({ word: w, points: scoreForWord(w) });
    }
    nobodyGot.sort((a, b) => (b.points - a.points) || a.word.localeCompare(b.word));
  }

  room.lastRound = {
    winnerSlot,
    longest: maxLen > 0 ? {
      words: longestWords,
      slots: [...longestBonusSlots].sort(),
      length: maxLen,
      bonusPoints: LONGEST_WORD_BONUS,
    } : null,
    results,
    boardSolution: room.boardSolution ? {
      wordCount: room.boardSolution.wordCount,
      maxScore: room.boardSolution.maxScore,
      nobodyGot,
    } : null,
  };

  // Bank round scores into totalScore and archive the player's words.
  for (const p of active) {
    p.totalScore += p.roundScore;
    p.pastRounds.push(p.roundWords.slice());
  }

  if (room.roundNum >= room.totalRounds) {
    finishGame(room);
  } else {
    room.phase = 'between';
  }
  broadcast(room);
}

function finishGame(room) {
  const active = room.players.slice(0, room.numPlayers);
  let best = 0;
  for (let i = 1; i < active.length; i++) {
    if (active[i].totalScore > active[best].totalScore) best = i;
  }
  room.winner = {
    slot: best,
    name: active[best].name || `Player ${best + 1}`,
    totalScore: active[best].totalScore,
  };
  room.phase = 'over';
}

function resetGame(room) {
  clearRoundTimer(room);
  room.phase = 'lobby';
  room.roundNum = 0;
  room.grid = null;
  room.roundEndsAt = null;
  room.lastRound = null;
  room.winner = null;
  for (const p of room.players) {
    p.roundScore = 0;
    p.totalScore = 0;
    p.roundWords = [];
    p.pastRounds = [];
    // A reset opens the lobby for a fresh roster — wipe identity too.
    // Disconnects alone never wipe identity; the player can keep the
    // same seat across wifi hiccups or a brief phone-locked period.
    p.name = '';
    p.joined = false;
    p.ready = false;
  }
}

// ---------- word submission ----------
function submitWord(room, slot, raw) {
  const player = room.players[slot];
  if (!player) return { ok: false, error: 'bad_slot' };
  if (room.phase !== 'playing') return { ok: false, error: 'not_playing' };
  const word = String(raw || '').trim().toLowerCase().replace(/[^a-z]/g, '');
  if (word.length < MIN_WORD_LEN) return { ok: false, error: 'too_short', word };
  if (!DICTIONARY.has(word)) return { ok: false, error: 'not_a_word', word };
  if (player.roundWords.some((w) => w.word === word)) return { ok: false, error: 'already_found', word };
  if (!isOnBoard(word, room.grid)) return { ok: false, error: 'not_on_board', word };
  const points = scoreForWord(word);
  player.roundWords.push({ word, points });
  player.roundScore += points;
  return { ok: true, word, points, roundScore: player.roundScore };
}

// ---------- socket handlers ----------
io.on('connection', (socket) => {
  socket.data.room = null;
  socket.data.role = null;
  socket.data.slot = null;

  // When a client drops, re-broadcast so the board's "connected" derivation
  // reflects reality. Identity (name/joined/ready) is left alone — it only
  // gets wiped on an explicit reset.
  socket.on('disconnect', () => {
    const code = socket.data.room;
    if (!code) return;
    const room = rooms.get(code);
    if (!room) return;
    setImmediate(() => broadcast(room));
  });

  socket.on('join', ({ code, role, slot, passphrase }, cb) => {
    const wanted = (code || DEFAULT_ROOM).toUpperCase();
    // No auto-create: rooms must be explicitly created by a human via POST
    // /api/rooms. The sole exception is the default room, guaranteed on boot.
    const existing = rooms.get(wanted);
    if (!existing) {
      if (cb) cb({ ok: false, error: 'room_not_found', code: wanted });
      return;
    }
    const supplied = String(passphrase || '');
    if (existing.passphrase !== supplied) {
      if (cb) cb({ ok: false, error: 'passphrase_required', code: wanted });
      return;
    }
    const room = existing;
    socket.join(room.code);
    socket.data.room = room.code;
    socket.data.role = role;
    socket.data.slot = typeof slot === 'number' ? slot : null;
    if (cb) cb({ ok: true, code: room.code });
    // Send just this socket the current state immediately so the UI can paint
    // before the next broadcast fires.
    socket.emit('state', publicState(room, socket.data.slot));
  });

  // Host changes the room's passphrase. Empty is rejected — every room is
  // locked. The default room can be re-keyed just like any other.
  socket.on('host:setPassphrase', ({ passphrase }, cb) => {
    const room = getRoom(socket.data.room);
    const pp = String(passphrase || '').trim().slice(0, 64);
    if (!pp) {
      if (cb) cb({ ok: false, error: 'Passphrase cannot be empty.' });
      return;
    }
    room.passphrase = pp;
    broadcast(room);
    if (cb) cb({ ok: true, hasPassphrase: true });
  });

  // A host already joined to a room can destroy it (except the default room).
  socket.on('host:deleteRoom', (_, cb) => {
    const code = socket.data.room;
    if (!code) { if (cb) cb({ ok: false, error: 'not_joined' }); return; }
    if (code === DEFAULT_ROOM) {
      if (cb) cb({ ok: false, error: 'cannot_delete_default_room' });
      return;
    }
    const room = rooms.get(code);
    if (!room) { if (cb) cb({ ok: false, error: 'room_not_found' }); return; }
    clearRoundTimer(room);
    io.to(code).emit('room_deleted', { code });
    if (cb) cb({ ok: true });
    setTimeout(() => { io.in(code).disconnectSockets(true); }, 50);
    rooms.delete(code);
  });

  // ---------- host controls ----------
  socket.on('host:setPlayers', ({ numPlayers }) => {
    const room = getRoom(socket.data.room);
    if (room.phase !== 'lobby') return;
    const n = Math.min(MAX_PLAYERS, Math.max(1, parseInt(numPlayers, 10) || 3));
    const prev = room.players;
    const next = makePlayers(n);
    for (let i = 0; i < n; i++) if (prev[i]) Object.assign(next[i], prev[i], { slot: i });
    room.players = next;
    room.numPlayers = n;
    broadcast(room);
  });

  socket.on('host:setRounds', ({ totalRounds }) => {
    const room = getRoom(socket.data.room);
    if (room.phase === 'playing') return;
    const n = Math.min(20, Math.max(1, parseInt(totalRounds, 10) || DEFAULT_TOTAL_ROUNDS));
    room.totalRounds = n;
    broadcast(room);
  });

  socket.on('host:setRoundSeconds', ({ roundSeconds }) => {
    const room = getRoom(socket.data.room);
    if (room.phase === 'playing') return;
    const n = Math.min(600, Math.max(15, parseInt(roundSeconds, 10) || DEFAULT_ROUND_SECONDS));
    room.roundSeconds = n;
    broadcast(room);
  });

  socket.on('host:startRound', (_, cb) => {
    const room = getRoom(socket.data.room);
    if (room.phase === 'playing') { if (cb) cb({ ok: false, error: 'already_playing' }); return; }
    if (room.phase === 'over') resetGame(room);
    if (room.roundNum >= room.totalRounds && room.phase !== 'lobby') {
      // Should not normally happen — finishGame already set phase='over'.
      if (cb) cb({ ok: false, error: 'game_complete' }); return;
    }
    startRound(room);
    if (cb) cb({ ok: true });
  });

  socket.on('host:endRound', (_, cb) => {
    const room = getRoom(socket.data.room);
    if (room.phase !== 'playing') { if (cb) cb({ ok: false, error: 'not_playing' }); return; }
    endRound(room);
    if (cb) cb({ ok: true });
  });

  socket.on('host:endGame', () => {
    const room = getRoom(socket.data.room);
    if (room.phase === 'lobby') return;
    clearRoundTimer(room);
    // If a round is in progress, finalize it first so its scores bank.
    if (room.phase === 'playing') endRound(room);
    // Now jump straight to game over regardless of rounds remaining.
    finishGame(room);
    broadcast(room);
  });

  socket.on('host:resetGame', () => {
    const room = getRoom(socket.data.room);
    resetGame(room);
    broadcast(room);
  });

  // ---------- player controls ----------
  socket.on('player:setName', ({ slot, name, ready }) => {
    const room = getRoom(socket.data.room);
    const pl = room.players[slot];
    if (!pl) return;
    pl.name = String(name || '').slice(0, 24);
    pl.joined = true;
    pl.ready = !!ready;
    socket.data.slot = slot;
    broadcast(room);
  });

  // Any joined player can start the game (or the next round). Mirrors
  // host:startRound but checks the caller is actually sitting in a slot.
  socket.on('player:startRound', (_, cb) => {
    const room = getRoom(socket.data.room);
    const slot = socket.data.slot;
    const pl = typeof slot === 'number' ? room.players[slot] : null;
    if (!pl || !pl.joined) {
      if (cb) cb({ ok: false, error: 'not_a_player' });
      return;
    }
    if (room.phase === 'playing') {
      if (cb) cb({ ok: false, error: 'already_playing' });
      return;
    }
    if (room.phase === 'over') resetGame(room);
    startRound(room);
    if (cb) cb({ ok: true });
  });

  // Any joined player can reset back to the lobby — useful if everyone agrees
  // to restart mid-game or after a game is over.
  socket.on('player:resetGame', (_, cb) => {
    const room = getRoom(socket.data.room);
    const slot = socket.data.slot;
    const pl = typeof slot === 'number' ? room.players[slot] : null;
    if (!pl || !pl.joined) {
      if (cb) cb({ ok: false, error: 'not_a_player' });
      return;
    }
    resetGame(room);
    broadcast(room);
    if (cb) cb({ ok: true });
  });

  // Word submission: respond with per-guess { ok, error, points } for fast UI
  // feedback. Also broadcast the updated state so scoreboards tick up live.
  socket.on('player:submitWord', ({ slot, word }, cb) => {
    const room = getRoom(socket.data.room);
    const target = typeof slot === 'number' ? slot : socket.data.slot;
    if (target == null) { if (cb) cb({ ok: false, error: 'no_slot' }); return; }
    const result = submitWord(room, target, word);
    if (cb) cb(result);
    if (result.ok) broadcast(room);
  });
});

if (require.main === module) {
  server.listen(PORT, () => {
    // Pre-create the default room so the landing page lists it.
    getRoom(DEFAULT_ROOM);
    console.log(`[boggle] listening on http://localhost:${PORT}`);
    console.log(`[boggle] default room code: ${DEFAULT_ROOM}`);
  });
}

module.exports = {
  app,
  server,
  io,
  rooms,
  rollBoard,
  isOnBoard,
  scoreForWord,
  submitWord,
  getRoom,
  DICTIONARY,
};
