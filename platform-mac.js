/**
 * macOS (Darwin) Native Platform Helpers
 * Menyediakan auto-paste (Cmd+V), kontrol jendela, hotkey, klik & scroll CoreGraphics (JXA),
 * daftar aplikasi berjalan, dan kontrol kecerahan layar tanpa dependensi eksternal.
 */
const { execFile, execFileSync, spawn } = require('child_process');

function escapeAppleScript(str) {
  return String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function runOsa(script, timeout = 3500) {
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ ok: !err, stdout: (stdout || '').trim(), error: err ? err.message : '' });
    });
  });
}

function runJxa(script, timeout = 3500) {
  return new Promise((resolve) => {
    execFile('osascript', ['-l', 'JavaScript', '-e', script], { encoding: 'utf8', timeout }, (err, stdout) => {
      resolve({ ok: !err, stdout: (stdout || '').trim(), error: err ? err.message : '' });
    });
  });
}

async function getFrontmostAppName() {
  const res = await runOsa(
    'tell application "System Events" to get name of first application process whose frontmost is true',
    1500
  );
  if (!res.ok || !res.stdout) return '';
  const name = res.stdout.trim();
  if (/^(WhisperWidget|Electron)$/i.test(name)) return '';
  return name;
}

async function pasteWithCmdV(targetAppName = '') {
  const lines = [];
  if (targetAppName) {
    lines.push(`tell application "${escapeAppleScript(targetAppName)}" to activate`);
    lines.push('delay 0.06');
  } else {
    lines.push('delay 0.06');
  }
  lines.push('tell application "System Events" to keystroke "v" using command down');
  const res = await runOsa(lines.join('\n'), 3000);
  if (!res.ok) {
    console.error('[macOS] Auto-paste osascript error:', res.error);
  }
  return res.ok;
}

function launchMacApp(appName) {
  try {
    spawn('open', ['-a', appName], { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch (e) {
    console.error('[macOS] Failed to launch app:', appName, e.message);
    return false;
  }
}

async function listRunningAppsMac() {
  const res = await runOsa(
    'tell application "System Events" to get name of every application process whose visible is true',
    2500
  );
  if (!res.ok || !res.stdout) return [];
  const names = res.stdout.split(',').map(s => s.trim()).filter(Boolean);
  return names
    .filter(n => !/^(WhisperWidget|Electron)$/i.test(n))
    .map((name, idx) => ({
      hwnd: idx + 1,
      process: name,
      title: name
    }));
}

async function focusAppMac(appName) {
  if (!appName) return false;
  const res = await runOsa(`tell application "${escapeAppleScript(appName)}" to activate`, 2500);
  return res.ok;
}

async function windowControlMac(op, appName = '') {
  const targetExpr = appName
    ? `application process "${escapeAppleScript(appName)}"`
    : 'first application process whose frontmost is true';

  let script = '';
  if (op === 'minimize') {
    script = `tell application "System Events" to tell (${targetExpr}) to click (first button of window 1 whose subrole is "AXMinimizeButton")`;
  } else if (op === 'maximize' || op === 'fullscreen') {
    script = `tell application "System Events" to tell (${targetExpr}) to click (first button of window 1 whose subrole is "AXFullScreenButton")`;
  } else if (op === 'close') {
    script = `tell application "System Events" to tell (${targetExpr}) to click (first button of window 1 whose subrole is "AXCloseButton")`;
  } else if (op === 'restore') {
    script = `tell application "System Events" to tell (${targetExpr}) to set value of attribute "AXFullScreen" of window 1 to false`;
  } else {
    return false;
  }
  const res = await runOsa(script, 2500);
  return res.ok;
}

const KEY_CODES = {
  enter: 36,
  return: 36,
  tab: 48,
  space: 49,
  escape: 53,
  esc: 53,
  backspace: 51,
  delete: 117,
  left: 123,
  right: 124,
  down: 125,
  up: 126,
  home: 115,
  end: 119,
  pageup: 116,
  pagedown: 121
};

async function pressHotkeyMac(rawKeys) {
  const parts = String(rawKeys || '').toLowerCase().split('+').map(s => s.trim()).filter(Boolean);
  if (parts.length === 0) return false;

  const key = parts[parts.length - 1];
  const mods = parts.slice(0, -1);
  const usingList = [];
  for (const m of mods) {
    if (m === 'ctrl' || m === 'control' || m === 'cmd' || m === 'command') {
      if (!usingList.includes('command down')) usingList.push('command down');
    } else if (m === 'alt' || m === 'option') {
      usingList.push('option down');
    } else if (m === 'shift') {
      usingList.push('shift down');
    }
  }
  const usingClause = usingList.length > 0 ? ` using {${usingList.join(', ')}}` : '';

  let cmd = '';
  if (KEY_CODES[key] !== undefined) {
    cmd = `tell application "System Events" to key code ${KEY_CODES[key]}${usingClause}`;
  } else {
    const mappedChar = key === 'plus' ? '=' : (key === 'minus' ? '-' : (key === 'slash' ? '/' : key));
    if (mappedChar.length === 1) {
      cmd = `tell application "System Events" to keystroke "${escapeAppleScript(mappedChar)}"${usingClause}`;
    } else {
      return false;
    }
  }
  const res = await runOsa(cmd, 2500);
  return res.ok;
}

async function clickAtMac(x, y, button = 'left', doubleClick = false) {
  const px = Math.round(Number(x) || 0);
  const py = Math.round(Number(y) || 0);
  const isRight = button === 'right';
  const downType = isRight ? '$.kCGEventRightMouseDown' : '$.kCGEventLeftMouseDown';
  const upType = isRight ? '$.kCGEventRightMouseUp' : '$.kCGEventLeftMouseUp';
  const btnConst = isRight ? '$.kCGMouseButtonRight' : '$.kCGMouseButtonLeft';
  const clicks = doubleClick ? 2 : 1;

  const jxa = `
    ObjC.import('CoreGraphics');
    const pt = $.CGPointMake(${px}, ${py});
    for (let i = 0; i < ${clicks}; i++) {
      const evDown = $.CGEventCreateMouseEvent(null, ${downType}, pt, ${btnConst});
      const evUp = $.CGEventCreateMouseEvent(null, ${upType}, pt, ${btnConst});
      $.CGEventPost($.kCGHIDEventTap, evDown);
      $.CGEventPost($.kCGHIDEventTap, evUp);
    }
  `;
  const res = await runJxa(jxa, 3000);
  return res.ok;
}

async function scrollMac(direction = 'down', amount = 120, x = null, y = null) {
  const dir = String(direction || 'down').toLowerCase();
  const mag = Math.max(1, Math.round((Number(amount) || 120) / 25));
  let dy = 0;
  let dx = 0;
  if (dir === 'down') dy = -mag;
  else if (dir === 'up') dy = mag;
  else if (dir === 'left') dx = mag;
  else if (dir === 'right') dx = -mag;
  else return false;

  const movePrefix = (x !== null && y !== null)
    ? `const mv = $.CGEventCreateMouseEvent(null, $.kCGEventMouseMoved, $.CGPointMake(${Math.round(x)}, ${Math.round(y)}), $.kCGMouseButtonLeft); $.CGEventPost($.kCGHIDEventTap, mv);`
    : '';

  const jxa = `
    ObjC.import('CoreGraphics');
    ${movePrefix}
    const ev = $.CGEventCreateScrollWheelEvent(null, $.kCGScrollEventUnitLine, 2, ${dy}, ${dx});
    $.CGEventPost($.kCGHIDEventTap, ev);
  `;
  const res = await runJxa(jxa, 2000);
  return res.ok;
}

function setBrightnessMac(targetPercent, delta = 0) {
  try {
    // Use macOS brightness key codes (144 = up, 145 = down)
    let steps = 0;
    let keyCode = 144;
    if (targetPercent !== null && targetPercent !== undefined) {
      keyCode = targetPercent >= 50 ? 144 : 145;
      steps = targetPercent >= 50 ? Math.round((targetPercent - 50) / 6.25) : Math.round((50 - targetPercent) / 6.25);
      steps = Math.max(1, Math.min(8, steps));
    } else {
      keyCode = delta >= 0 ? 144 : 145;
      steps = Math.max(1, Math.min(6, Math.round(Math.abs(delta) / 8) || 3));
    }
    const lines = ['tell application "System Events"'];
    for (let i = 0; i < steps; i++) {
      lines.push(`  key code ${keyCode}`);
    }
    lines.push('end tell');
    execFileSync('osascript', ['-e', lines.join('\n')], { timeout: 2500 });
    return { ok: true, message: targetPercent !== null ? `Kecerahan layar disesuaikan (~${targetPercent}%)` : 'Kecerahan layar disesuaikan' };
  } catch (err) {
    return { ok: false, message: `Gagal mengatur kecerahan layar di macOS: ${err.message}` };
  }
}

module.exports = {
  getFrontmostAppName,
  pasteWithCmdV,
  launchMacApp,
  listRunningAppsMac,
  focusAppMac,
  windowControlMac,
  pressHotkeyMac,
  clickAtMac,
  scrollMac,
  setBrightnessMac
};
