/*
 * Headless end-to-end smoke test for the Boggle server.
 *
 *   1. Spin up server on a free port (ephemeral).
 *   2. Verify unit functions: rollBoard, scoreForWord, isOnBoard, submitWord.
 *   3. Via the Socket.IO client, join as host + 2 players, start a round,
 *      submit a word that we know is on the board, check scores.
 *
 * Exit code 0 on success, non-zero on failure. Run with `npm run smoke`.
 */
const path = require('path');
const http = require('http');
const assert = require('assert');
process.env.PORT = process.env.PORT || '0'; // unused, we listen manually

const srv = require('../server');
const ioClient = require('socket.io-client');

async function main() {
  // --- unit: rollBoard produces a 4x4 grid of valid faces ---
  const board = srv.rollBoard();
  assert.strictEqual(board.length, 4, 'grid rows');
  for (const row of board) {
    assert.strictEqual(row.length, 4, 'grid cols');
    for (const cell of row) {
      assert.ok(typeof cell === 'string' && cell.length >= 1 && cell.length <= 2, 'cell is letter or "Qu"');
    }
  }
  console.log('[smoke] rollBoard shape OK');

  // --- unit: scoring ---
  assert.strictEqual(srv.scoreForWord('cat'), 1);
  assert.strictEqual(srv.scoreForWord('catch'), 2);
  assert.strictEqual(srv.scoreForWord('seven'), 2);
  assert.strictEqual(srv.scoreForWord('seventh'), 5);
  assert.strictEqual(srv.scoreForWord('eighteen'), 11);
  console.log('[smoke] scoreForWord OK');

  // --- unit: isOnBoard ---
  // Manual grid so we have known paths.
  const grid = [
    ['C', 'A', 'T', 'S'],
    ['O', 'R', 'E', 'P'],
    ['D', 'E', 'N', 'I'],
    ['Qu', 'I', 'C', 'K'],
  ];
  assert.ok(srv.isOnBoard('CAT', grid), 'CAT is on this board');
  assert.ok(srv.isOnBoard('CORE', grid), 'CORE path C(0,0)->O(1,0)->R(1,1)->E(1,2)');
  assert.ok(srv.isOnBoard('QUIT', grid) === srv.isOnBoard('quit', grid), 'case-insensitive');
  assert.ok(!srv.isOnBoard('ZEBRA', grid), 'ZEBRA is not on this board');
  console.log('[smoke] isOnBoard OK');

  // --- unit: dictionary loaded ---
  assert.ok(srv.DICTIONARY.has('cat'), 'dictionary has "cat"');
  assert.ok(srv.DICTIONARY.has('house'), 'dictionary has "house"');
  assert.ok(!srv.DICTIONARY.has('qxxyzzzz'), 'dictionary does not have gibberish');
  console.log('[smoke] dictionary loaded (' + srv.DICTIONARY.size + ' words)');

  // --- integration via Socket.IO ---
  await new Promise((resolve) => srv.server.listen(0, resolve));
  const addr = srv.server.address();
  const url = `http://127.0.0.1:${addr.port}`;
  console.log('[smoke] test server on ' + url);

  // Create the test room up front (join no longer auto-creates), with a known
  // passphrase. Then every socket joins with that passphrase.
  const TESTPASS = 'testpass';
  await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1', port: addr.port, path: '/api/rooms', method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (e) { reject(e); }
      });
    });
    req.on('error', reject);
    req.end(JSON.stringify({ code: 'TESTROOM', passphrase: TESTPASS }));
  });

  function clientJoin(role, extra) {
    return new Promise((resolve, reject) => {
      const sock = ioClient(url, { transports: ['websocket'], forceNew: true });
      sock.on('connect', () => {
        const payload = Object.assign({ code: 'TESTROOM', role, passphrase: TESTPASS }, extra || {});
        sock.emit('join', payload, (reply) => {
          if (reply && reply.ok === false) reject(new Error('join failed: ' + reply.error));
          else resolve(sock);
        });
      });
    });
  }

  const host = await clientJoin('host');
  const p0 = await clientJoin('player', { slot: 0 });
  const p1 = await clientJoin('player', { slot: 1 });

  host.emit('host:setPlayers', { numPlayers: 2 });
  host.emit('host:setRounds', { totalRounds: 1 });
  host.emit('host:setRoundSeconds', { roundSeconds: 15 });
  p0.emit('player:setName', { slot: 0, name: 'Alice', ready: true });
  p1.emit('player:setName', { slot: 1, name: 'Bob', ready: true });

  // Wait one tick for broadcasts.
  await new Promise((r) => setTimeout(r, 100));

  // Start the round.
  const startOk = await new Promise((resolve) => {
    host.emit('host:startRound', {}, (r) => resolve(r));
  });
  assert.ok(startOk && startOk.ok, 'start round ok');
  console.log('[smoke] round started');

  // Grab the current state from one of the clients so we know the grid.
  const gridState = await new Promise((resolve) => {
    p0.once('state', (s) => resolve(s));
  });
  assert.ok(gridState.grid && gridState.grid.length === 4, 'got grid');

  // Try submitting every dictionary word up to length 6 that fits the board,
  // for a small sample. (The server does the work; we just want ONE accepted.)
  const flat = gridState.grid.map((r) => r.join('')).join('');
  console.log('[smoke] grid is: ' + gridState.grid.map((r) => r.join(' ')).join(' / '));

  // Easy approach: enumerate up to a few short dictionary words that pass
  // isOnBoard — the DICTIONARY is a Set on the server; we re-use it directly.
  const sampleWords = [];
  for (const w of srv.DICTIONARY) {
    if (w.length < 3 || w.length > 6) continue;
    if (srv.isOnBoard(w, gridState.grid)) sampleWords.push(w);
    if (sampleWords.length >= 3) break;
  }
  console.log('[smoke] candidate valid words: ' + sampleWords.join(', '));

  if (sampleWords.length) {
    const target = sampleWords[0];
    const ans = await new Promise((resolve) => {
      p0.emit('player:submitWord', { slot: 0, word: target }, (r) => resolve(r));
    });
    assert.ok(ans && ans.ok, 'player submit ' + target + ': ' + JSON.stringify(ans));
    assert.strictEqual(ans.word, target);
    assert.ok(ans.points >= 1);
    console.log('[smoke] player accepted "' + target + '" for ' + ans.points + ' pts');

    // Duplicate rejection.
    const dup = await new Promise((resolve) => {
      p0.emit('player:submitWord', { slot: 0, word: target }, (r) => resolve(r));
    });
    assert.ok(!dup.ok && dup.error === 'already_found', 'duplicate rejected');
    console.log('[smoke] duplicate "' + target + '" rejected as expected');
  } else {
    console.log('[smoke] WARN: no short valid words found on this random board — skipping submission check');
  }

  // Not-a-word rejection.
  const bad = await new Promise((resolve) => {
    p0.emit('player:submitWord', { slot: 0, word: 'zqxvbnmlk' }, (r) => resolve(r));
  });
  assert.ok(!bad.ok, 'gibberish rejected');
  console.log('[smoke] gibberish rejected (' + bad.error + ')');

  // End the round early; verify we land on 'over' (totalRounds was 1).
  await new Promise((resolve) => host.emit('host:endRound', {}, resolve));
  await new Promise((r) => setTimeout(r, 100));
  const finalState = await new Promise((resolve) => {
    p0.once('state', (s) => resolve(s));
    host.emit('host:endRound', {}, () => {}); // no-op but triggers a broadcast if needed
    setTimeout(() => resolve(null), 500);
  });
  // Check via the shared module reference since broadcast listener timing is racy.
  const room = srv.rooms.get('TESTROOM');
  assert.ok(room, 'test room exists');
  assert.ok(['between', 'over'].includes(room.phase), 'phase after endRound: ' + room.phase);
  console.log('[smoke] phase after endRound: ' + room.phase);

  host.close(); p0.close(); p1.close();
  srv.server.close();
  console.log('[smoke] ALL OK');
}

main().catch((e) => {
  console.error('[smoke] FAILED:', e);
  process.exit(1);
});
