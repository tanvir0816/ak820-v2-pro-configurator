'use strict';
/** Pure tray/background policy (unit-tested, no Electron import).
 * Closing the window hides to tray ONLY while Musical Rhythm is
 * streaming and the user kept "Keep playing when the window is
 * closed" on. Explicit Quit (tray menu) always quits. If the app is
 * fully quit the music stops — the keyboard stores no Musical
 * Rhythm state of its own. */
function shouldHideOnClose(state) {
  const s = state || {};
  return !s.quitting && !!s.musicActive && s.keepInTray !== false;
}
function trayMenuItems(state) {
  const s = state || {};
  return [
    { label: s.musicActive ? '🎵 Musical Rhythm playing' : 'AK820 Configurator', enabled: false },
    { type: 'separator' },
    { label: 'Open AK820 Configurator', action: 'open' },
    { label: 'Quit', action: 'quit' },
  ];
}
module.exports = { shouldHideOnClose, trayMenuItems };
