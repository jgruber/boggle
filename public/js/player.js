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
  const $playerStartBtn = document.getElementById('playerStartBtn');
  const $playerResetBtn = document.getElementById('playerResetBtn');
  const $longestBanner = document.getElementById('longestBanner');
  const $reviewCard = document.getElementById('reviewCard');
  const $reviewCommon = document.getElementById('reviewCommon');
  const $reviewUnique = document.getElementById('reviewUnique');
  const $reviewMissed = document.getElementById('reviewMissed');
  const $reviewNobodySection = document.getElementById('reviewNobodySection');
  const $reviewNobody = document.getElementById('reviewNobody');
  const $possibleSummary = document.getElementById('possibleSummary');

  // ---------- room settings drawer ----------
  // A gear in the topbar lets any player tweak Players / Rounds / Seconds
  // without opening the host page. The three dropdowns dispatch the same
  // host:set* events the host page uses, which the server accepts from any
  // joined socket (the setPlayers handler itself still gates on phase).
  const $settingsBtn = document.getElementById('settingsBtn');
  const $settingsPanel = document.getElementById('settingsPanel');
  const $settingsPlayers = document.getElementById('settingsPlayers');
  const $settingsRounds = document.getElementById('settingsRounds');
  const $settingsSeconds = document.getElementById('settingsSeconds');
  const $settingsHint = document.getElementById('settingsHint');
  const $settingsDoneBtn = document.getElementById('settingsDoneBtn');
  const $settingsClearOnBad = document.getElementById('settingsClearOnBad');

  // Per-browser UI preferences (not room-wide). Clear-on-bad wipes the input
  // after a rejected guess so the next tap starts a fresh word, which is the
  // nicer default now that the soft keyboard is suppressed and the main way
  // to type is tapping tiles.
  const PREF_CLEAR_ON_BAD_KEY = 'bgl:pref:clearOnBad';
  function prefClearOnBad() {
    try { return localStorage.getItem(PREF_CLEAR_ON_BAD_KEY) === '1'; } catch (_) { return false; }
  }
  function setPrefClearOnBad(on) {
    try { localStorage.setItem(PREF_CLEAR_ON_BAD_KEY, on ? '1' : '0'); } catch (_) {}
  }
  $settingsClearOnBad.checked = prefClearOnBad();
  $settingsClearOnBad.addEventListener('change', () => {
    setPrefClearOnBad($settingsClearOnBad.checked);
  });

  function syncSettingsPanel(state) {
    if (!state) return;
    if (document.activeElement !== $settingsPlayers && state.numPlayers != null) {
      $settingsPlayers.value = String(state.numPlayers);
    }
    if (document.activeElement !== $settingsRounds && state.totalRounds != null) {
      $settingsRounds.value = String(state.totalRounds);
    }
    if (document.activeElement !== $settingsSeconds && state.roundSeconds != null) {
      $settingsSeconds.value = String(state.roundSeconds);
    }
    const playing = state.phase === 'playing';
    // Players can only be changed in lobby (server-enforced); everything
    // else is adjustable between rounds or after game over.
    $settingsPlayers.disabled = state.phase !== 'lobby';
    $settingsRounds.disabled = playing;
    $settingsSeconds.disabled = playing;
    if (playing) {
      $settingsHint.textContent = 'Round in progress — settings locked.';
    } else if (state.phase !== 'lobby') {
      $settingsHint.textContent = 'Player count can only be changed from the lobby.';
    } else {
      $settingsHint.textContent = 'Changes apply to the whole room.';
    }
  }

  $settingsBtn.addEventListener('click', () => {
    const open = $settingsPanel.hidden;
    $settingsPanel.hidden = !open;
    if (open) syncSettingsPanel(BGL.state);
  });
  $settingsDoneBtn.addEventListener('click', () => {
    $settingsPanel.hidden = true;
  });
  $settingsPlayers.addEventListener('change', () => {
    sock.emit('host:setPlayers', { numPlayers: parseInt($settingsPlayers.value, 10) });
  });
  $settingsRounds.addEventListener('change', () => {
    sock.emit('host:setRounds', { totalRounds: parseInt($settingsRounds.value, 10) });
  });
  $settingsSeconds.addEventListener('change', () => {
    sock.emit('host:setRoundSeconds', { roundSeconds: parseInt($settingsSeconds.value, 10) });
  });

  $playerStartBtn.addEventListener('click', () => {
    $playerStartBtn.disabled = true;
    sock.emit('player:startRound', {}, (r) => {
      $playerStartBtn.disabled = false;
      if (r && r.ok === false) alert('Could not start round: ' + (r.error || 'unknown'));
    });
  });
  $playerResetBtn.addEventListener('click', () => {
    if (confirm('Back to the lobby and clear scores?')) sock.emit('player:resetGame');
  });

  const $playPanel = document.getElementById('playPanel');
  const $roundNum = document.getElementById('roundNum');
  const $totalRounds = document.getElementById('totalRounds');
  const $myScore = document.getElementById('myScore');
  const $myTime = document.getElementById('myTime');
  const $miniGrid = document.getElementById('miniGrid');
  const $wordForm = document.getElementById('wordForm');
  const $wordInput = document.getElementById('wordInput');
  const $wordSubmit = document.getElementById('wordSubmit');
  const $wordBackspace = document.getElementById('wordBackspace');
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
      const p = state && state.players[i];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'primary';
      // Only a slot held by a currently-connected socket is treated as
      // taken; a slot whose player has disconnected is empty and anyone
      // can walk up and claim it. The server wipes identity after a short
      // grace so the empty-slot case is the stable common state.
      if (p && p.joined && p.connected) {
        b.disabled = true;
        b.textContent = `Player ${i + 1} · ${p.name || 'taken'}`;
      } else {
        b.textContent = `Player ${i + 1}`;
      }
      b.addEventListener('click', () => {
        slot = i;
        // Reflect the slot in the URL so a reload keeps it.
        const u = new URL(window.location.href);
        u.searchParams.set('slot', String(i));
        history.replaceState(null, '', u.toString());
        $slotPicker.hidden = true;
        // Re-join with the new slot so the server links this socket to it
        // (so player:setName knows which slot to target). Must include the
        // passphrase — without it the server silently rejects the join,
        // no state broadcast fires, and the name-entry card never shows.
        const passphrase = (typeof BGL.getPassphrase === 'function') ? BGL.getPassphrase() : '';
        sock.emit('join', { code: BGL.room, role: 'player', slot, passphrase });
        // Show name-entry right now. If we're reclaiming a slot that's
        // already ready, the next onState will hide this and route us to
        // the waiting view — but we never want the UI to look dead if the
        // join didn't trigger a state change.
        const me = BGL.state && BGL.state.players && BGL.state.players[i];
        if (!me || !me.ready) showNameEntry();
      });
      $slotButtons.appendChild(b);
    }
  }

  function showNameEntry() {
    $slotPicker.hidden = true;
    $nameEntry.hidden = false;
    $slotLabel.textContent = `Player ${slot + 1}`;
    $brand.textContent = `Player ${slot + 1}`;
    const $edit = document.getElementById('editNameBtn');
    if ($edit) $edit.hidden = true;
    $nameInput.value = savedName();
    $pickSlotBtn.hidden = urlSlot != null; // only show if they can re-pick
  }

  // Pencil icon in the topbar: change the player's name without losing the
  // seat. Available once the player has set a name on the server.
  const $editNameBtn = document.getElementById('editNameBtn');
  $editNameBtn.addEventListener('click', () => {
    if (slot == null) return;
    const current = (BGL.state && BGL.state.players && BGL.state.players[slot] && BGL.state.players[slot].name) || '';
    const next = window.prompt('Change your name:', current);
    if (next == null) return; // cancelled
    const trimmed = String(next).trim().slice(0, 24) || `Player ${slot + 1}`;
    saveName(trimmed);
    sock.emit('player:setName', { slot, name: trimmed, ready: true });
  });

  $readyBtn.addEventListener('click', () => {
    const name = ($nameInput.value || '').trim().slice(0, 24);
    if (!name) { $readyStatus.textContent = 'Please type a name.'; return; }
    saveName(name);
    sock.emit('player:setName', { slot, name, ready: true });
    $readyStatus.textContent = 'Ready!';
    // Optimistically transition out of the name-entry card into the waiting
    // view so the Start button is on screen immediately — the next broadcast
    // will reconcile the server view. Scroll the start area into view on
    // phones where the scoreboard pushes it below the fold.
    $nameEntry.hidden = true;
    $waiting.hidden = false;
    if (BGL.state && BGL.state.players && BGL.state.players[slot]) {
      BGL.state.players[slot].ready = true;
      BGL.state.players[slot].name = name;
      BGL.state.players[slot].joined = true;
      renderWaiting(BGL.state);
    }
    requestAnimationFrame(() => {
      if ($waiting.scrollIntoView) $waiting.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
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
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'mini-cell' + (ch.length > 1 ? ' qu' : '');
        cell.textContent = ch;
        // Tap a tile to type its letter(s). The 'Qu' face adds two letters
        // at once, matching how a real guess would spell it.
        cell.addEventListener('click', () => {
          if ($wordInput.disabled) return;
          $wordInput.value = ($wordInput.value || '') + ch.toLowerCase();
          $wordInput.focus();
          // Tiny visual feedback: brief "tapped" class.
          cell.classList.add('tapped');
          setTimeout(() => cell.classList.remove('tapped'), 150);
        });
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

  // On-screen backspace. The grid composes via taps (soft keyboard is
  // suppressed with inputmode="none" so the letter grid stays visible on
  // phones), so give players a way to undo a letter without a keyboard. A
  // 'Qu' tile was added as a pair, so pop both when it's at the end.
  $wordBackspace.addEventListener('click', () => {
    if ($wordInput.disabled) return;
    const v = $wordInput.value || '';
    if (v.length >= 2 && v.slice(-2).toLowerCase() === 'qu') {
      $wordInput.value = v.slice(0, -2);
    } else {
      $wordInput.value = v.slice(0, -1);
    }
    $wordInput.focus();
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
        if (prefClearOnBad()) {
          $wordInput.value = '';
        } else {
          // Keep text so the player can fix it; but select it for easy retype
          $wordInput.select();
        }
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

    // ---- title / message ----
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
      $waitingMsg.textContent = 'Anybody can tap Start to begin the round.';
    }

    // ---- Start / Reset buttons ----
    // Lobby → start game. Between → start next round. Over → new game.
    if (state.phase === 'over') {
      $playerStartBtn.textContent = 'Start a new game';
      $playerStartBtn.hidden = false;
      $playerResetBtn.hidden = true;
    } else if (state.phase === 'between') {
      $playerStartBtn.textContent = `Start round ${state.roundNum + 1}`;
      $playerStartBtn.hidden = false;
      $playerResetBtn.hidden = false;
    } else {
      $playerStartBtn.textContent = 'Start round 1';
      $playerStartBtn.hidden = false;
      $playerResetBtn.hidden = true;
    }

    // ---- longest-word banner ----
    if (lr && lr.longest && lr.longest.words && lr.longest.words.length) {
      const L = lr.longest;
      const names = L.slots
        .map((s) => (state.players[s] ? (state.players[s].name || `Player ${s + 1}`) : `Player ${s + 1}`))
        .join(', ');
      const mine = L.slots.includes(slot);
      $longestBanner.className = 'longest-banner' + (mine ? ' mine' : '');
      $longestBanner.hidden = false;
      $longestBanner.innerHTML =
        `<div class="label">Longest word · +${L.bonusPoints} bonus</div>` +
        `<div class="words">${L.words.map((w) => escapeHtml(w.toUpperCase())).join(', ')}` +
        ` <span class="hint">(${L.length} letters)</span></div>` +
        `<div class="credit">${mine ? 'You earned the bonus' : 'Credit: '}${mine ? '' : escapeHtml(names)}</div>`;
    } else {
      $longestBanner.hidden = true;
      $longestBanner.innerHTML = '';
    }

    // ---- review (color-coded) ----
    const sol = lr && lr.boardSolution;
    if (lr && lr.results && lr.results[slot]) {
      const me = lr.results[slot];
      renderReviewList($reviewCommon, me.common, 'You got some common words, nice.');
      renderReviewList($reviewUnique, me.unique, 'No unique finds this round.');
      renderReviewList($reviewMissed, me.missed, 'You matched everything found! 🎉');
      if (sol && sol.nobodyGot && sol.nobodyGot.length) {
        renderReviewList($reviewNobody, sol.nobodyGot, '');
        $reviewNobodySection.hidden = false;
      } else {
        $reviewNobodySection.hidden = true;
      }
      $reviewCard.hidden = false;
    } else {
      $reviewCard.hidden = true;
      $reviewNobodySection.hidden = true;
    }

    // ---- possible-words summary line in the waiting-head card ----
    if (sol) {
      const myCount = (lr.results && lr.results[slot]) ? lr.results[slot].wordCount : 0;
      $possibleSummary.innerHTML =
        `You found <strong>${myCount}</strong> of <strong>${sol.wordCount}</strong> possible words` +
        ` · max score <strong>${sol.maxScore}</strong> pts`;
      $possibleSummary.hidden = false;
    } else {
      $possibleSummary.hidden = true;
    }

    // ---- totals scoreboard ----
    for (const p of active) {
      const row = document.createElement('div');
      row.className = 'scoreline' + (p.slot === slot ? ' me' : '');
      if (state.winner && state.winner.slot === p.slot) row.classList.add('winner');
      row.innerHTML =
        `<span>${escapeHtml(p.name || `Player ${p.slot + 1}`)}</span>` +
        `<span>${p.totalScore} pts</span>`;
      $waitingScoreboard.appendChild(row);
    }
  }

  function renderReviewList(el, items, emptyText) {
    el.innerHTML = '';
    if (!items || !items.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = emptyText;
      el.appendChild(li);
      return;
    }
    for (const w of items) {
      const li = document.createElement('li');
      li.innerHTML = `<span>${escapeHtml(w.word.toUpperCase())}</span><span class="pts">+${w.points}</span>`;
      el.appendChild(li);
    }
  }

  function escapeHtml(s) {
    return String(s || '').replace(/[&<>"']/g, (m) => (
      { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]
    ));
  }

  function onState(state) {
    // Keep the settings dropdowns in sync whenever anyone changes the room.
    if (!$settingsPanel.hidden) syncSettingsPanel(state);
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
      $brand.textContent = (me && me.name) || `Player ${slot + 1}`;
      $editNameBtn.hidden = !(me && me.name);
      if ($nameInput.value === '') $nameInput.value = (me && me.name) || savedName();
      $pickSlotBtn.hidden = urlSlot != null;
      return;
    }
    $nameEntry.hidden = true;
    $slotPicker.hidden = true;
    $brand.textContent = me.name || `Player ${slot + 1}`;
    $editNameBtn.hidden = false;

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
