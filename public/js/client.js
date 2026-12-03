// Shared client bootstrap: reads room code from URL, connects socket,
// joins with a role, and fires onState(state) on every update.
//
// Rooms are always locked with a passphrase. The passphrase is stored under
// `bgl:pass:<ROOM>` in localStorage; a `?pass=XYZ` URL param (used by QR codes
// the board generates) is absorbed and then scrubbed from the browser URL.
(function () {
  function qs(name, dflt) {
    const u = new URL(window.location.href);
    return u.searchParams.get(name) || dflt;
  }
  const ROOM = (qs('room', 'BOGGLE') || 'BOGGLE').toUpperCase();
  const PASS_KEY = 'bgl:pass:' + ROOM;

  function getPassphrase() {
    try { return localStorage.getItem(PASS_KEY) || ''; } catch (_) { return ''; }
  }
  function setPassphrase(v) {
    try {
      if (v) localStorage.setItem(PASS_KEY, v);
      else localStorage.removeItem(PASS_KEY);
    } catch (_) {}
  }

  // If the page landed here with ?pass=XYZ (e.g. a QR code from the board),
  // stash it so the user never sees the passphrase prompt. Scrub the param
  // from the URL so the passphrase doesn't linger in browser history.
  (function absorbPassphraseFromUrl() {
    const u = new URL(window.location.href);
    const fromUrl = u.searchParams.get('pass');
    if (fromUrl) {
      setPassphrase(fromUrl);
      u.searchParams.delete('pass');
      history.replaceState(null, '', u.toString());
    }
  })();

  function showLockedScreen(errorText) {
    const overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    Object.assign(overlay.style, {
      position: 'fixed', inset: '0', zIndex: '9999',
      background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)',
      color: '#f8fafc', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px',
    });
    // Plain text input, name="joinSecret", no form — keeps browsers from
    // offering to save this as a password.
    overlay.innerHTML =
      '<div style="max-width:420px;width:100%;background:rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.18);border-radius:14px;padding:28px;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,0.5);">' +
      '  <h2 style="margin-top:0">Room &ldquo;' + ROOM + '&rdquo; is locked</h2>' +
      '  <p id="bglLockMsg" style="margin:8px 0 18px;color:rgba(255,255,255,0.85)">Enter the passphrase to join.</p>' +
      '  <div style="display:flex;flex-direction:column;gap:10px">' +
      '    <input id="bglLockInput" name="joinSecret" type="text" autocomplete="off" data-lpignore="true" data-1p-ignore="true" data-form-type="other" placeholder="passphrase" style="padding:10px 12px;font-size:1rem;border-radius:6px;border:1px solid rgba(255,255,255,0.3);background:rgba(0,0,0,0.3);color:#fff" />' +
      '    <button id="bglLockSubmit" type="button" style="padding:10px 16px;font-size:1rem;background:#f5c842;color:#211a04;border:none;border-radius:6px;font-weight:700;cursor:pointer">Unlock</button>' +
      '  </div>' +
      '  <p style="margin-top:14px"><a href="/" style="color:#f5c842">&larr; back to room picker</a></p>' +
      '</div>';
    document.body.appendChild(overlay);
    const input = overlay.querySelector('#bglLockInput');
    const msg = overlay.querySelector('#bglLockMsg');
    if (errorText) msg.textContent = errorText;
    input.focus();
    function submit() {
      const val = input.value;
      if (!val) return;
      setPassphrase(val);
      overlay.remove();
      window.location.reload();
    }
    overlay.querySelector('#bglLockSubmit').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  }

  window.BGL = {
    room: ROOM,
    socket: null,
    state: null,
    connect(role, extra, onState) {
      const sock = io();
      this.socket = sock;
      sock.on('connect', () => {
        const payload = Object.assign({ code: ROOM, role, passphrase: getPassphrase() }, extra || {});
        sock.emit('join', payload, (reply) => {
          if (!reply || reply.ok !== false) return;
          if (reply.error === 'passphrase_required') {
            setPassphrase('');
            showLockedScreen('Wrong passphrase. Try again.');
          } else if (reply.error === 'room_not_found') {
            setPassphrase('');
            alert('Room "' + ROOM + '" does not exist. Create it from the home page.');
            window.location.href = '/';
          }
        });
      });
      sock.on('state', (s) => {
        this.state = s;
        if (onState) onState(s);
      });
      sock.on('room_deleted', () => {
        alert('This room was deleted by the host.');
        window.location.href = '/';
      });
      return sock;
    },
    qs,
    getPassphrase,
    setPassphrase,
  };
})();
