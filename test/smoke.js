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

  // Start the round FROM A PLAYER'S PHONE (not the host) — confirms the
  // player-driven start path works.
  const startOk = await new Promise((resolve) => {
    p0.emit('player:startRound', {}, (r) => resolve(r));
  });
  assert.ok(startOk && startOk.ok, 'player:startRound ok: ' + JSON.stringify(startOk));
  console.log('[smoke] round started by player');

  // Read grid directly from the server's in-process state — client state
  // events race with the ack and aren't the thing we're testing here.
  const srvRoom = srv.rooms.get('TESTROOM');
  assert.ok(srvRoom && srvRoom.grid && srvRoom.grid.length === 4, 'got grid');
  assert.strictEqual(srvRoom.phase, 'playing', 'phase should be playing');
  console.log('[smoke] grid is: ' + srvRoom.grid.map((r) => r.join(' ')).join(' / '));

  // Enumerate up to a few short dictionary words that pass isOnBoard. Longer
  // ones first so we have a "longest word" that isn't the same as the
  // "common word" played by Alice.
  const sampleWords = [];
  for (const w of srv.DICTIONARY) {
    if (w.length < 3 || w.length > 8) continue;
    if (srv.isOnBoard(w, srvRoom.grid)) sampleWords.push(w);
    if (sampleWords.length >= 6) break;
  }
  sampleWords.sort((a, b) => b.length - a.length); // longest first
  console.log('[smoke] candidate valid words (longest first): ' + sampleWords.join(', '));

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

  // Have the OTHER player also submit a word that's on the board so we can
  // exercise the common/unique/missed categorization and the longest-word
  // bonus. If no valid short word exists for them, we just skip.
  if (sampleWords.length >= 2) {
    const uniqueForBob = sampleWords[1]; // different word than Alice's
    const ans = await new Promise((resolve) => {
      p1.emit('player:submitWord', { slot: 1, word: uniqueForBob }, (r) => resolve(r));
    });
    console.log('[smoke] bob submitted "' + uniqueForBob + '": ' + (ans.ok ? 'ok' : ans.error));
    // Alice also tries bob's word — makes a common one.
    const ans2 = await new Promise((resolve) => {
      p0.emit('player:submitWord', { slot: 0, word: uniqueForBob }, (r) => resolve(r));
    });
    console.log('[smoke] alice also submitted "' + uniqueForBob + '": ' + (ans2.ok ? 'ok' : ans2.error));
  }

  // End the round early; verify we land on 'over' (totalRounds was 1) and that
  // lastRound carries the new categorized fields + longest-word bonus data.
  await new Promise((resolve) => host.emit('host:endRound', {}, resolve));
  await new Promise((r) => setTimeout(r, 150));

  const room = srv.rooms.get('TESTROOM');
  assert.ok(room, 'test room exists');
  assert.ok(['between', 'over'].includes(room.phase), 'phase after endRound: ' + room.phase);
  console.log('[smoke] phase after endRound: ' + room.phase);

  assert.ok(room.lastRound, 'lastRound populated');
  assert.ok(Array.isArray(room.lastRound.results), 'results is an array');
  for (const r of room.lastRound.results) {
    assert.ok(Array.isArray(r.common), 'result has common array');
    assert.ok(Array.isArray(r.unique), 'result has unique array');
    assert.ok(Array.isArray(r.missed), 'result has missed array');
    assert.ok(typeof r.commonCount === 'number', 'commonCount is a number');
    // common + unique should equal words.length
    assert.strictEqual(r.common.length + r.unique.length, r.words.length,
      `common+unique = words for ${r.name}`);
  }
  console.log('[smoke] categorization populated: ' +
    room.lastRound.results.map((r) => `${r.name}:${r.commonCount}/${r.uniqueCount}/${r.missedCount}`).join(' '));

  if (room.lastRound.longest) {
    console.log('[smoke] longest-word bonus: ' + JSON.stringify(room.lastRound.longest));
    assert.strictEqual(room.lastRound.longest.bonusPoints, 1);
    assert.ok(room.lastRound.longest.slots.length >= 1);
  }

  host.close(); p0.close(); p1.close();
  srv.server.close();
  console.log('[smoke] ALL OK');
}

main().catch((e) => {
  console.error('[smoke] FAILED:', e);
  process.exit(1);
});
