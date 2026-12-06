// Project-specific room bootstrap. Shared mechanics in room-client-node.
// Preserves the pre-refactor slate theming.
window.BGL = RoomClient.create({
  globalName:   'BGL',
  storagePrefix:'bgl:pass:',
  defaultRoom:  'BOGGLE',
  accent:       '#fcbf49',
  bgGradient:   'linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)',
});
