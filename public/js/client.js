// Shared client bootstrap: reads room code from URL, connects socket,
// joins with a role, and fires onState(state) on every update.
(function () {
  function qs(name, dflt) {
    const u = new URL(window.location.href);
    return u.searchParams.get(name) || dflt;
  }
  const ROOM = (qs('room', 'BOGGLE') || 'BOGGLE').toUpperCase();

  window.BGL = {
    room: ROOM,
    socket: null,
    state: null,
    connect(role, extra, onState) {
      const sock = io();
      this.socket = sock;
      sock.on('connect', () => {
        const payload = Object.assign({ code: ROOM, role }, extra || {});
        sock.emit('join', payload);
      });
      sock.on('state', (s) => {
        this.state = s;
        if (onState) onState(s);
      });
      return sock;
    },
    qs,
  };
})();
