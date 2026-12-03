(function () {
  const DEFAULT_ROOM = 'BOGGLE';
  const STORAGE_KEY = 'bgl:lastRoom';

  const $roomInput = document.getElementById('roomInput');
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

  function handleRoomFormSubmit() {
    const room = sanitize($roomInput.value);
    if (!room) return;
    setActiveRoom(room);
    loadRooms();
  }

  $roomFormSubmit.addEventListener('click', handleRoomFormSubmit);
  $roomInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleRoomFormSubmit(); }
  });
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
      main.innerHTML =
        `<span class="code">${r.code}</span>` +
        `<span class="meta">${r.phase} · ${r.playersJoined}/${r.numPlayers} players · round ${r.round}/${r.totalRounds}</span>`;
      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'primary small';
      useBtn.textContent = 'Use';
      useBtn.addEventListener('click', () => setActiveRoom(r.code));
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
