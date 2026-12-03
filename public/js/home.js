(function () {
  const DEFAULT_ROOM = 'BOGGLE';
  const STORAGE_KEY = 'bgl:lastRoom';

  const $roomInput = document.getElementById('roomInput');
  const $passInput = document.getElementById('joinSecret');
  const $roomFormSubmit = document.getElementById('roomFormSubmit');
  const $activeDisplay = document.getElementById('activeRoomDisplay');
  const $roomList = document.getElementById('roomList');
  const $refresh = document.getElementById('refreshRooms');

  const ROLES = ['board', 'host', 'player'];

  function sanitize(code) {
    return String(code || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
  }

  function urlRoom() {
    const u = new URL(window.location.href);
    return sanitize(u.searchParams.get('room'));
  }

  function currentRoom() {
    return urlRoom() || sanitize(localStorage.getItem(STORAGE_KEY)) || DEFAULT_ROOM;
  }

  function setActiveRoom(code, { reflectInUrl = true } = {}) {
    const room = sanitize(code) || DEFAULT_ROOM;
    try { localStorage.setItem(STORAGE_KEY, room); } catch (_) {}
    $activeDisplay.textContent = room;
    $roomInput.value = room;
    for (const role of ROLES) {
      const a = document.getElementById(`link-${role}`);
      if (!a) continue;
      a.href = `/${role}.html?room=${encodeURIComponent(room)}`;
    }
    if (reflectInUrl) {
      const u = new URL(window.location.href);
      u.searchParams.set('room', room);
      history.replaceState(null, '', u.toString());
    }
    highlightActive(room);
  }

  function highlightActive(room) {
    [...$roomList.querySelectorAll('li')].forEach((li) => {
      li.classList.toggle('active', li.dataset.code === room);
    });
  }

  // A locked room that we don't have the passphrase for: prompt once and stash.
  function promptAndStorePassphrase(code) {
    const p = prompt(`Room "${code}" is locked. Enter the passphrase:`);
    if (p == null) return false;
    try { localStorage.setItem('bgl:pass:' + code, p); } catch (_) {}
    return true;
  }

  async function handleRoomFormSubmit() {
    const room = sanitize($roomInput.value);
    if (!room) return;
    const pass = $passInput.value;

    // Does the room already exist on the server? If not, this submit is a
    // "create room" request.
    let exists = false;
    try {
      const r = await fetch('/api/rooms');
      const j = await r.json();
      exists = (j.rooms || []).some((row) => row.code === room);
    } catch (_) {}

    if (!exists) {
      if (!pass) {
        alert(`Room "${room}" doesn't exist yet. Enter a passphrase to create it.`);
        $passInput.focus();
        return;
      }
      try {
        const r = await fetch('/api/rooms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: room, passphrase: pass }),
        });
        const j = await r.json();
        if (!j.ok) {
          alert(`Could not create room: ${j.error || 'unknown error'}`);
          return;
        }
      } catch (err) {
        alert(`Could not create room: ${err.message}`);
        return;
      }
    }

    if (pass) {
      try { localStorage.setItem('bgl:pass:' + room, pass); } catch (_) {}
    }
    setActiveRoom(room);
    $passInput.value = '';
    loadRooms();
  }

  $roomFormSubmit.addEventListener('click', handleRoomFormSubmit);
  // Enter in either field triggers the handler. We avoid a <form>+submit so
  // password managers don't offer to save the passphrase as a web login.
  for (const el of [$roomInput, $passInput]) {
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); handleRoomFormSubmit(); }
    });
  }
  $refresh.addEventListener('click', loadRooms);

  function renderRooms(rooms) {
    $roomList.innerHTML = '';
    if (!rooms.length) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.textContent = 'No active rooms yet. Type a name above to create one.';
      $roomList.appendChild(empty);
      return;
    }
    for (const r of rooms) {
      const li = document.createElement('li');
      li.dataset.code = r.code;
      const main = document.createElement('div');
      main.className = 'room-info';
      const lockIcon = r.hasPassphrase ? '<span title="passphrase required">🔒</span> ' : '';
      main.innerHTML =
        `<span class="code">${lockIcon}${r.code}</span>` +
        `<span class="meta">${r.phase} · ${r.playersJoined}/${r.numPlayers} players · round ${r.round}/${r.totalRounds}</span>`;
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'primary small';
      useBtn.textContent = 'Use';
      useBtn.addEventListener('click', () => {
        if (r.hasPassphrase) {
          const have = (() => { try { return localStorage.getItem('bgl:pass:' + r.code); } catch (_) { return null; }})();
          if (!have && !promptAndStorePassphrase(r.code)) return;
        }
        setActiveRoom(r.code);
      });
      li.appendChild(main);
      li.appendChild(useBtn);
      $roomList.appendChild(li);
    }
    highlightActive(currentRoom());
  }

  async function loadRooms() {
    try {
      const res = await fetch('/api/rooms');
      const j = await res.json();
      renderRooms(j.rooms || []);
    } catch (_) {
      renderRooms([]);
    }
  }

  setActiveRoom(currentRoom(), { reflectInUrl: !!urlRoom() });
  loadRooms();
})();
