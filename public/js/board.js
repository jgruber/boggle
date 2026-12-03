(function () {
  document.getElementById('roomCode').textContent = BGL.room;
  const socket = BGL.connect('board', null, onState);

  const $lobby = document.getElementById('lobby');
  const $qrGrid = document.getElementById('qrGrid');
  const $lobbyStatus = document.getElementById('lobbyStatus');

  const $play = document.getElementById('play');
  const $boggleGrid = document.getElementById('boggleGrid');
  const $roundNum = document.getElementById('roundNum');
  const $totalRounds = document.getElementById('totalRounds');
  const $pie = document.getElementById('pie');
  const $pieTime = document.getElementById('pieTime');
  const $scoreboard = document.getElementById('scoreboard');
  const $statusBanner = document.getElementById('statusBanner');

  const $between = document.getElementById('between');
  const $betweenRoundNum = document.getElementById('betweenRoundNum');
  const $betweenWinner = document.getElementById('betweenWinner');
  const $betweenScore = document.getElementById('betweenScore');
  const $betweenGrids = document.getElementById('betweenGrids');

  const $winner = document.getElementById('winner');
  const $winnerName = document.getElementById('winnerName');
  const $winnerScore = document.getElementById('winnerScore');
  const $winnerSub = document.getElementById('winnerSub');

  let timerRaf = null;
  let currentRoundDurationMs = 0;
  let lastGridKey = '';
  let lastRoundScores = {}; // slot -> roundScore, used for score-bump animation

  function playerPageUrl(slot) {
    const base = window.location.origin + '/player.html';
    // The board already knows the room's passphrase (it had to supply one to
    // join), so bake it into the QR URL. The player page reads it from the
    // URL on first load and then scrubs the param out of history.
    const pass = BGL.getPassphrase ? BGL.getPassphrase() : '';
    let url = `${base}?room=${encodeURIComponent(BGL.room)}&slot=${slot}`;
    if (pass) url += `&pass=${encodeURIComponent(pass)}`;
    return url;
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (m) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
    ));
  }

  function renderLobby(state) {
    $lobby.hidden = false;
    $play.hidden = true;
    $between.hidden = true;
    $winner.hidden = true;

    $qrGrid.innerHTML = '';
    for (let i = 0; i < state.numPlayers; i++) {
      const p = state.players[i];
      const url = playerPageUrl(i);
      const card = document.createElement('div');
      card.className = 'qr-card';
      const status = p && p.ready
        ? '<div class="status ready">✓ Ready</div>'
        : p && p.joined
          ? `<div class="status joined">${escapeHtml(p.name || '(no name)')}</div>`
          : '<div class="status">waiting…</div>';
      card.innerHTML =
        `<h3>Player ${i + 1}</h3>` +
        `<img src="/qr?data=${encodeURIComponent(url)}" alt="QR for player ${i + 1}" />` +
        `<a class="player-link" href="${escapeHtml(url)}" target="_blank" rel="noopener">User ${i + 1}</a>` +
        status;
      $qrGrid.appendChild(card);
    }
    const readyCount = state.players.slice(0, state.numPlayers).filter((p) => p.ready).length;
    if (readyCount < state.numPlayers) {
      $lobbyStatus.textContent = `${readyCount} of ${state.numPlayers} players ready.`;
    } else {
      $lobbyStatus.textContent =
        `All ${state.numPlayers} players ready — host: open /host.html and tap "Start round".`;
    }
  }

  function renderGrid(state) {
    if (!state.grid) return;
    const key = state.grid.map((row) => row.join('')).join('|');
    if (key === lastGridKey) return;
    lastGridKey = key;
    $boggleGrid.innerHTML = '';
    for (let r = 0; r < state.grid.length; r++) {
      for (let c = 0; c < state.grid[r].length; c++) {
        const ch = state.grid[r][c];
        const cell = document.createElement('div');
        cell.className = 'boggle-cell' + (ch.length > 1 ? ' qu' : '');
        cell.textContent = ch;
        // Simple stagger-in on grid refresh
        cell.style.opacity = '0';
        cell.style.transform = 'scale(0.6) rotate(-6deg)';
        cell.style.transition = `opacity 0.3s ${(r * 4 + c) * 40}ms, transform 0.4s ${(r * 4 + c) * 40}ms`;
        $boggleGrid.appendChild(cell);
        requestAnimationFrame(() => {
          cell.style.opacity = '1';
          cell.style.transform = 'scale(1) rotate(0deg)';
        });
      }
    }
  }

  function renderScoreboard(state) {
    const active = state.players.slice(0, state.numPlayers);
    // Rank by roundScore first (what matters live this round), then totalScore.
    const ranked = active
      .map((p) => ({ ...p }))
      .sort((a, b) => (b.roundScore - a.roundScore) || (b.totalScore - a.totalScore) || (a.slot - b.slot));
    const topScore = ranked[0] ? ranked[0].roundScore : 0;
    $scoreboard.innerHTML = '';
    ranked.forEach((p, idx) => {
      const li = document.createElement('li');
      const isLeader = p.roundScore === topScore && topScore > 0;
      li.className = 'score-row' + (isLeader ? ' leader' : '');
      li.innerHTML =
        `<span class="rank">${idx + 1}</span>` +
        `<span class="name">${escapeHtml(p.name || `Player ${p.slot + 1}`)}</span>` +
        `<span class="round">${p.roundScore}</span>` +
        `<span class="total">(${p.totalScore})</span>`;
      // Bump animation when roundScore ticks up
      if (lastRoundScores[p.slot] != null && p.roundScore > lastRoundScores[p.slot]) {
        li.classList.add('bump');
      }
      $scoreboard.appendChild(li);
    });
    // Save current scores for next diff
    lastRoundScores = {};
    for (const p of active) lastRoundScores[p.slot] = p.roundScore;
  }

  function renderPie(state) {
    if (!state.roundEndsAt) {
      $pie.style.background = `conic-gradient(var(--pie-fill) 0deg 360deg, var(--pie-bg) 360deg)`;
      $pieTime.textContent = formatSecs(state.roundSeconds || 0);
      $pie.classList.remove('warn', 'danger');
      if (timerRaf) { cancelAnimationFrame(timerRaf); timerRaf = null; }
      return;
    }
    currentRoundDurationMs = state.roundSeconds * 1000;
    const endsAt = state.roundEndsAt;
    if (timerRaf) cancelAnimationFrame(timerRaf);
    function tick() {
      const remaining = Math.max(0, endsAt - Date.now());
      const frac = currentRoundDurationMs > 0 ? remaining / currentRoundDurationMs : 0;
      const deg = Math.max(0, Math.min(360, frac * 360));
      $pie.style.background =
        `conic-gradient(var(--pie-fill) 0deg ${deg}deg, var(--pie-bg) ${deg}deg 360deg)`;
      $pieTime.textContent = formatSecs(Math.ceil(remaining / 1000));
      // visual urgency cues
      $pie.classList.toggle('warn', remaining <= currentRoundDurationMs * 0.33 && remaining > 10000);
      $pie.classList.toggle('danger', remaining <= 10000 && remaining > 0);
      if (remaining > 0) timerRaf = requestAnimationFrame(tick);
    }
    tick();
  }

  function formatSecs(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${m}:${String(sec).padStart(2, '0')}`;
  }

  function renderStatus(state) {
    $statusBanner.textContent = state.message || '';
  }

  function renderBetween(state) {
    const lr = state.lastRound;
    if (!lr) return;
    $betweenRoundNum.textContent = state.roundNum;
    const winner = lr.results[lr.winnerSlot] || lr.results[0];
    $betweenWinner.textContent = winner ? winner.name : '—';
    $betweenScore.textContent = winner ? `${winner.roundScore} pts · ${winner.words.length} words` : '0 pts';

    $betweenGrids.innerHTML = '';
    // Winner first, then everyone else in score order.
    const ordered = lr.results.slice().sort((a, b) => {
      if (a.slot === lr.winnerSlot) return -1;
      if (b.slot === lr.winnerSlot) return 1;
      return b.roundScore - a.roundScore;
    });
    for (const r of ordered) {
      const card = document.createElement('div');
      card.className = 'between-card' + (r.slot === lr.winnerSlot ? ' winner-card' : '');
      const wordsHtml = r.words
        .slice()
        .sort((a, b) => b.points - a.points || a.word.localeCompare(b.word))
        .map((w) => `<li><span>${escapeHtml(w.word)}</span><span class="pts">+${w.points}</span></li>`)
        .join('');
      card.innerHTML =
        `<h3>${escapeHtml(r.name)} <span class="score">${r.roundScore} pts</span></h3>` +
        `<ul class="wordlist">${wordsHtml || '<li class="hint">(no words)</li>'}</ul>`;
      $betweenGrids.appendChild(card);
    }
  }

  function renderWinnerOverlay(state) {
    if (state.phase === 'over' && state.winner) {
      $winner.hidden = false;
      $winnerName.textContent = state.winner.name;
      $winnerScore.textContent = `${state.winner.totalScore} pts`;
      $winnerSub.textContent = `after ${state.roundNum} round${state.roundNum === 1 ? '' : 's'}`;
    } else {
      $winner.hidden = true;
    }
  }

  function onState(state) {
    if (state.phase === 'lobby') {
      renderLobby(state);
      return;
    }
    $lobby.hidden = true;
    if (state.phase === 'playing') {
      $play.hidden = false;
      $between.hidden = true;
      $winner.hidden = true;
      $roundNum.textContent = state.roundNum;
      $totalRounds.textContent = state.totalRounds;
      renderGrid(state);
      renderScoreboard(state);
      renderPie(state);
      renderStatus(state);
    } else if (state.phase === 'between') {
      $play.hidden = true;
      $between.hidden = false;
      $winner.hidden = true;
      renderBetween(state);
    } else if (state.phase === 'over') {
      // Keep the between view visible underneath so last round's words show
      // behind the winner overlay. If no last round was played we fall through.
      if (state.lastRound) {
        $play.hidden = true;
        $between.hidden = false;
        renderBetween(state);
      }
      renderWinnerOverlay(state);
    }
    // Reset grid cache when leaving play so the next round animates afresh.
    if (state.phase !== 'playing') lastGridKey = '';
  }
})();
