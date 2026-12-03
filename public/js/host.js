(function () {
  document.getElementById('roomCode').textContent = BGL.room;
  document.getElementById('boardLink').href = `/board.html?room=${encodeURIComponent(BGL.room)}`;
  const socket = BGL.connect('host', null, onState);

  const $numPlayers = document.getElementById('numPlayers');
  const $totalRounds = document.getElementById('totalRounds');
  const $roundSeconds = document.getElementById('roundSeconds');
  const $playersMini = document.getElementById('playersMini');
  const $phase = document.getElementById('phase');
  const $roundNum = document.getElementById('roundNum');
  const $totalRoundsLabel = document.getElementById('totalRoundsLabel');
  const $timerLine = document.getElementById('timerLine');
  const $startRound = document.getElementById('startRound');
  const $endRound = document.getElementById('endRound');
  const $endGame = document.getElementById('endGame');
  const $resetGame = document.getElementById('resetGame');
  const $scoreGrid = document.getElementById('scoreGrid');
  const $lastRoundInfo = document.getElementById('lastRoundInfo');

  $numPlayers.addEventListener('change', () => {
    socket.emit('host:setPlayers', { numPlayers: parseInt($numPlayers.value, 10) });
  });
  $totalRounds.addEventListener('change', () => {
    socket.emit('host:setRounds', { totalRounds: parseInt($totalRounds.value, 10) });
  });
  $roundSeconds.addEventListener('change', () => {
    socket.emit('host:setRoundSeconds', { roundSeconds: parseInt($roundSeconds.value, 10) });
  });
  $startRound.addEventListener('click', () => {
    socket.emit('host:startRound', {}, (r) => {
      if (r && !r.ok) alert('Could not start round: ' + (r.error || 'unknown'));
    });
  });
  $endRound.addEventListener('click', () => {
    socket.emit('host:endRound', {}, () => {});
  });
  $endGame.addEventListener('click', () => {
    if (confirm('End the game now? The current leader wins.')) socket.emit('host:endGame');
  });
  $resetGame.addEventListener('click', () => {
    if (confirm('Reset everything back to the lobby?')) socket.emit('host:resetGame');
  });

  const $roomPassphrase = document.getElementById('roomPassphrase');
  const $setPassphrase = document.getElementById('setPassphrase');
  const $deleteRoom = document.getElementById('deleteRoom');
  $setPassphrase.addEventListener('click', () => {
    const pp = ($roomPassphrase.value || '').trim();
    if (!pp) { alert('Passphrase cannot be empty.'); return; }
    socket.emit('host:setPassphrase', { passphrase: pp }, (r) => {
      if (r && r.ok) {
        try { localStorage.setItem('bgl:pass:' + BGL.room, pp); } catch (_) {}
        $roomPassphrase.value = '';
        alert('Passphrase updated. Players already in the room stay connected; new joiners need the new passphrase.');
      } else {
        alert('Could not update passphrase: ' + ((r && r.error) || 'unknown'));
      }
    });
  });
  $deleteRoom.addEventListener('click', () => {
    if (!confirm(`Delete room "${BGL.room}"? Everyone will be kicked.`)) return;
    socket.emit('host:deleteRoom', {}, (r) => {
      if (r && r.ok) {
        try { localStorage.removeItem('bgl:pass:' + BGL.room); } catch (_) {}
        window.location.href = '/';
      } else {
        alert('Could not delete room: ' + ((r && r.error) || 'unknown'));
      }
    });
  });

  function esc(s) {
    return String(s || '').replace(/[&<>"']/g, (m) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
    ));
  }

  function renderPlayers(state) {
    $playersMini.innerHTML = '';
    for (let i = 0; i < state.numPlayers; i++) {
      const p = state.players[i];
      const live = !!p.connected;
      const chip = document.createElement('div');
      // Only live, connected sockets get a named label — a disconnected
      // slot is treated as empty and reads "waiting" so a fresh player
      // can take it next round.
      chip.className = 'player-chip' + (live && p.ready ? ' ready' : '');
      const label = live && p.ready
        ? 'ready'
        : live && p.joined
          ? 'joined'
          : 'waiting';
      const name = live && (p.ready || p.joined) && p.name
        ? p.name
        : `Player ${i + 1}`;
      chip.innerHTML =
        `<span>${esc(name)}</span>` +
        `<span class="state">${label}</span>`;
      $playersMini.appendChild(chip);
    }
  }

  function renderScores(state) {
    $scoreGrid.innerHTML = '';
    for (let i = 0; i < state.numPlayers; i++) {
      const p = state.players[i];
      const card = document.createElement('div');
      card.className = 'score-card';
      card.innerHTML =
        `<div class="name">${esc(p.name || `Player ${i + 1}`)}</div>` +
        `<div class="round">${p.roundScore} pts</div>` +
        `<div class="count">${p.wordCount} word${p.wordCount === 1 ? '' : 's'} this round</div>` +
        `<div class="total">Total: ${p.totalScore}</div>`;
      $scoreGrid.appendChild(card);
    }
  }

  function renderLastRound(state) {
    const lr = state.lastRound;
    if (!lr) {
      $lastRoundInfo.innerHTML = '<span class="hint">No round finished yet.</span>';
      return;
    }
    const parts = [];
    const ordered = lr.results.slice().sort((a, b) => b.roundScore - a.roundScore);
    for (const r of ordered) {
      const isWinner = r.slot === lr.winnerSlot;
      parts.push(
        `<div class="result-row${isWinner ? ' winner' : ''}">` +
          `<span>${isWinner ? '🏆 ' : ''}${esc(r.name)}</span>` +
          `<span>${r.roundScore} pts · ${r.words.length} words</span>` +
        `</div>`
      );
    }
    $lastRoundInfo.innerHTML = parts.join('');
  }

  let timerInterval = null;
  function startTimerLine(endsAt) {
    stopTimerLine();
    function tick() {
      const left = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
      const m = Math.floor(left / 60), s = left % 60;
      $timerLine.textContent = `Time left: ${m}:${String(s).padStart(2, '0')}`;
      if (left <= 0) stopTimerLine();
    }
    tick();
    timerInterval = setInterval(tick, 500);
  }
  function stopTimerLine() {
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
  }

  function onState(state) {
    $numPlayers.value = String(state.numPlayers);
    $totalRounds.value = String(state.totalRounds);
    $roundSeconds.value = String(state.roundSeconds);
    $phase.textContent = state.phase;
    $roundNum.textContent = state.roundNum;
    $totalRoundsLabel.textContent = state.totalRounds;

    renderPlayers(state);
    renderScores(state);
    renderLastRound(state);

    if (state.phase === 'playing' && state.roundEndsAt) {
      startTimerLine(state.roundEndsAt);
    } else {
      stopTimerLine();
      $timerLine.textContent = state.phase === 'between'
        ? 'Round ended. Tap "Start round" for the next one.'
        : state.phase === 'over'
          ? 'Game over.'
          : state.phase === 'lobby'
            ? 'Lobby — waiting for setup.'
            : '—';
    }

    // Button enablement
    const canStart = state.phase === 'lobby' || state.phase === 'between';
    $startRound.disabled = !canStart;
    $startRound.textContent =
      state.phase === 'between' ? `Start round ${state.roundNum + 1}` :
      state.phase === 'lobby' ? 'Start round 1' :
      state.phase === 'over' ? 'Game over' :
      'Start round';
    $endRound.disabled = state.phase !== 'playing';
    $endGame.disabled = state.phase === 'lobby';

    // Setup locks during a round
    const setupLocked = state.phase === 'playing';
    $numPlayers.disabled = state.phase !== 'lobby';
    $totalRounds.disabled = setupLocked;
    $roundSeconds.disabled = setupLocked;

    // Default room ("BOGGLE") can be re-keyed but not deleted.
    $deleteRoom.disabled = BGL.room === 'BOGGLE';
    $deleteRoom.title = BGL.room === 'BOGGLE' ? 'The default room cannot be deleted.' : '';
  }
})();
