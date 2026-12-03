(function () {
  document.getElementById('roomCode').textContent = BGL.room;

  const urlSlot = BGL.qs('slot', null);
  let slot = urlSlot == null ? null : Math.max(0, Math.min(7, parseInt(urlSlot, 10) || 0));

  const $slotPicker = document.getElementById('slotPicker');
  const $slotButtons = document.getElementById('slotButtons');
  const $nameEntry = document.getElementById('nameEntry');
  const $slotLabel = document.getElementById('slotLabel');
  const $nameInput = document.getElementById('nameInput');
  const $readyBtn = document.getElementById('readyBtn');
  const $pickSlotBtn = document.getElementById('pickSlotBtn');
  const $readyStatus = document.getElementById('readyStatus');
  const $brand = document.getElementById('brand');

  const $waiting = document.getElementById('waiting');
  const $waitingTitle = document.getElementById('waitingTitle');
  const $waitingMsg = document.getElementById('waitingMsg');
  const $waitingScoreboard = document.getElementById('waitingScoreboard');

  const $playPanel = document.getElementById('playPanel');
  const $roundNum = document.getElementById('roundNum');
  const $totalRounds = document.getElementById('totalRounds');
  const $myScore = document.getElementById('myScore');
  const $myTime = document.getElementById('myTime');
  const $miniGrid = document.getElementById('miniGrid');
  const $wordForm = document.getElementById('wordForm');
  const $wordInput = document.getElementById('wordInput');
  const $wordSubmit = document.getElementById('wordSubmit');
  const $guessFeedback = document.getElementById('guessFeedback');
  const $wordCount = document.getElementById('wordCount');
  const $wordList = document.getElementById('wordList');

  // Remember name per (room, slot) so a reload doesn't force re-entry.
  function nameKey() { return `bgl:name:${BGL.room}:${slot}`; }
  function savedName() {
    if (slot == null) return '';
    try { return localStorage.getItem(nameKey()) || ''; } catch (_) { return ''; }
  }
  function saveName(name) {
    if (slot == null) return;
    try { localStorage.setItem(nameKey(), name); } catch (_) {}
  }

  const sock = BGL.connect('player', { slot }, onState);

  // ---------- slot handling ----------
  function showSlotPicker(state) {
    $slotPicker.hidden = false;
    $nameEntry.hidden = true;
    $waiting.hidden = true;
    $playPanel.hidden = true;
    $slotButtons.innerHTML = '';
    const n = state ? state.numPlayers : 4;
    for (let i = 0; i < n; i++) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'primary';
      b.textContent = `Player ${i + 1}`;
      if (state && state.players[i] && state.players[i].joined) {
        b.disabled = true;
        b.textContent = `Player ${i + 1} · ${state.players[i].name || 'taken'}`;
      }
      b.addEventListener('click', () => {
        slot = i;
        // Reflect the slot in the URL so a reload keeps it.
        const u = new URL(window.location.href);
        u.searchParams.set('slot', String(i));
        history.replaceState(null, '', u.toString());
        $slotPicker.hidden = true;
        showNameEntry();
        // Re-join with the picked slot so the server records it.
        sock.emit('join', { code: BGL.room, role: 'player', slot });
      });
      $slotButtons.appendChild(b);
    }
  }

  function showNameEntry() {
    $slotPicker.hidden = true;
    $nameEntry.hidden = false;
    $slotLabel.textContent = `Player ${slot + 1}`;
    $brand.textContent = `Player ${slot + 1}`;
    $nameInput.value = savedName();
    $pickSlotBtn.hidden = urlSlot != null; // only show if they can re-pick
  }

  $readyBtn.addEventListener('click', () => {
    const name = ($nameInput.value || '').trim().slice(0, 24);
    if (!name) { $readyStatus.textContent = 'Please type a name.'; return; }
    saveName(name);
    sock.emit('player:setName', { slot, name, ready: true });
    $readyStatus.textContent = 'Ready! Waiting for the host…';
  });
  $pickSlotBtn.addEventListener('click', () => {
    $nameEntry.hidden = true;
    showSlotPicker(BGL.state);
  });

  // ---------- grid ----------
  let lastGridKey = '';
  function renderMiniGrid(state) {
    if (!state.grid) return;
    const key = state.grid.map((row) => row.join('')).join('|');
    if (key === lastGridKey) return;
    lastGridKey = key;
    $miniGrid.innerHTML = '';
    for (let r = 0; r < state.grid.length; r++) {
      for (let c = 0; c < state.grid[r].length; c++) {
        const ch = state.grid[r][c];
        const cell = document.createElement('div');
        cell.className = 'mini-cell' + (ch.length > 1 ? ' qu' : '');
        cell.textContent = ch;
        $miniGrid.appendChild(cell);
      }
    }
  }

  // ---------- word submission ----------
  $wordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = ($wordInput.value || '').trim();
    if (!raw) return;
    submitWord(raw);
  });

  // Auto-submit on space/enter even if the user doesn't tap the button.
  $wordInput.addEventListener('keydown', (e) => {
    if (e.key === ' ' && $wordInput.value.trim()) {
      e.preventDefault();
      submitWord($wordInput.value.trim());
    }
  });

  let feedbackTimeout = null;
  function flashFeedback(cls, text) {
    $guessFeedback.className = 'guess-feedback ' + cls;
    $guessFeedback.textContent = text;
    if (feedbackTimeout) clearTimeout(feedbackTimeout);
    feedbackTimeout = setTimeout(() => {
      if ($guessFeedback.textContent === text) {
        $guessFeedback.textContent = '';
        $guessFeedback.className = 'guess-feedback';
      }
    }, 1800);
  }

  function submitWord(raw) {
    sock.emit('player:submitWord', { slot, word: raw }, (r) => {
      if (!r) return;
      if (r.ok) {
        flashFeedback('good', `✓ ${r.word.toUpperCase()} +${r.points}`);
        $wordInput.value = '';
      } else {
        const msgs = {
          too_short: 'Too short (min 3 letters)',
          not_a_word: `"${(r.word || raw).toUpperCase()}" — not in dictionary`,
          already_found: `"${(r.word || raw).toUpperCase()}" already used`,
          not_on_board: `"${(r.word || raw).toUpperCase()}" not on the board`,
          not_playing: 'Round not active',
        };
        const cls = r.error === 'already_found' ? 'warn' : 'bad';
        flashFeedback(cls, msgs[r.error] || r.error || 'Rejected');
        // Keep text so the player can fix it; but select it for easy retype
        $wordInput.select();
      }
    });
  }

  // ---------- timer ----------
  let timerRaf = null;
  function renderMyTime(state) {
    if (!state.roundEndsAt) {
      $myTime.textContent = '—';
      $myTime.className = 'value';
      if (timerRaf) { cancelAnimationFrame(timerRaf); timerRaf = null; }
      return;
    }
    function tick() {
      const left = Math.max(0, Math.ceil((state.roundEndsAt - Date.now()) / 1000));
      const m = Math.floor(left / 60), s = left % 60;
      $myTime.textContent = `${m}:${String(s).padStart(2, '0')}`;
      $myTime.classList.toggle('warn', left <= 30 && left > 10);
      $myTime.classList.toggle('danger', left <= 10 && left > 0);
      if (left > 0) timerRaf = requestAnimationFrame(tick);
    }
    if (timerRaf) cancelAnimationFrame(timerRaf);
    tick();
  }

  // ---------- word list ----------
  function renderWordList(me) {
    const words = (me && me.roundWords) || [];
    $wordCount.textContent = String(words.length);
    // Render newest-last. CSS reverses column order visually so newest appears
    // at the top — this keeps our DOM growth cheap (just appendChild).
    // To avoid redrawing the whole list, only append new items.
    const already = $wordList.childElementCount;
    for (let i = already; i < words.length; i++) {
      const w = words[i];
      const li = document.createElement('li');
      li.innerHTML = `<span>${w.word.toUpperCase()}</span><span class="pts">+${w.points}</span>`;
      $wordList.appendChild(li);
    }
    // If a round reset (length shrank), rebuild.
    if (words.length < already) {
      $wordList.innerHTML = '';
      for (const w of words) {
        const li = document.createElement('li');
        li.innerHTML = `<span>${w.word.toUpperCase()}</span><span class="pts">+${w.points}</span>`;
        $wordList.appendChild(li);
      }
    }
  }

  // ---------- waiting screen between rounds / game over ----------
  function renderWaiting(state) {
    const lr = state.lastRound;
    $waitingScoreboard.innerHTML = '';
    const active = state.players.slice(0, state.numPlayers)
      .map((p) => ({ ...p }))
      .sort((a, b) => b.totalScore - a.totalScore);
    if (state.phase === 'over' && state.winner) {
      $waitingTitle.textContent = state.winner.slot === slot ? '🏆 You won!' : 'Game over';
      $waitingMsg.textContent =
        state.winner.slot === slot
          ? `You finished with ${state.winner.totalScore} points.`
          : `${state.winner.name} wins with ${state.winner.totalScore} points.`;
    } else if (state.phase === 'between' && lr) {
      const winner = lr.results[lr.winnerSlot];
      $waitingTitle.textContent = `Round ${state.roundNum} complete`;
      $waitingMsg.textContent = winner
        ? (winner.slot === slot
            ? `You won round ${state.roundNum} with ${winner.roundScore} points!`
            : `${winner.name} won round ${state.roundNum} with ${winner.roundScore} points.`)
        : 'Waiting for the next round…';
    } else {
      $waitingTitle.textContent = 'Get ready';
      $waitingMsg.textContent = 'Waiting for the host to start the round…';
    }
    for (const p of active) {
      const row = document.createElement('div');
      row.className = 'row' + (p.slot === slot ? ' me' : '');
      if (state.winner && state.winner.slot === p.slot) row.classList.add('winner');
      row.innerHTML =
        `<span>${escapeHtml(p.name || `Player ${p.slot + 1}`)}</span>` +
        `<span>${p.totalScore} pts</span>`;
      $waitingScoreboard.appendChild(row);
    }
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (m) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
    ));
  }

  function onState(state) {
    if (slot == null) {
      showSlotPicker(state);
      return;
    }
    const me = state.players[slot];
    if (!me || !me.ready) {
      $slotPicker.hidden = true;
      $nameEntry.hidden = false;
      $waiting.hidden = true;
      $playPanel.hidden = true;
      $slotLabel.textContent = `Player ${slot + 1}`;
      $brand.textContent = `Player ${slot + 1}`;
      if ($nameInput.value === '') $nameInput.value = (me && me.name) || savedName();
      $pickSlotBtn.hidden = urlSlot != null;
      return;
    }
    $nameEntry.hidden = true;
    $slotPicker.hidden = true;
    $brand.textContent = me.name || `Player ${slot + 1}`;

    if (state.phase === 'playing') {
      $waiting.hidden = true;
      $playPanel.hidden = false;
      $roundNum.textContent = state.roundNum;
      $totalRounds.textContent = state.totalRounds;
      $myScore.textContent = me.roundScore;
      renderMiniGrid(state);
      renderMyTime(state);
      renderWordList(me);
      $wordSubmit.disabled = false;
      $wordInput.disabled = false;
    } else {
      $playPanel.hidden = true;
      $waiting.hidden = false;
      renderWaiting(state);
      // reset wordlist DOM so the next round starts clean
      $wordList.innerHTML = '';
    }
  }
})();
