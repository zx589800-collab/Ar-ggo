// ==========================================================
// GLOBAL AR HUNT v8.3 3D - 獨立防作弊模組 (anticheat.js)
// 行車模式(≥60km/h鎖槍) + 防飛人(>180km/h) + 伺服器時間校正 + 受擊驗算
// ==========================================================

export const DRIVE_LOCK_KMH = 60;
export const DRIVE_UNLOCK_KMH = 50;
export const TELEPORT_KMH = 180;
export const MAX_VALID_ACC_M = 30;
export const TELEPORT_MAX_ACC_M = 25;
export const TELEPORT_MIN_DIST_M = 60;
export const EXEMPT_MS = 5000;
export const TELEPORT_STREAK_NEEDED = 2;
export const STATIC_STREAK_NEEDED = 6;
export const DRIVE_UNLOCK_HOLD_MS = 2500;
export const WARN_LOCK_MS = 20000;
export const MAX_STRIKES = 3;
export const MAX_SINGLE_HIT_DMG = 350;
export const MAX_ROCKET_HIT_DMG = 95;
export const MAX_DPS_PER_SEC = 420;
export const RANGE_TOLERANCE_M = 80;

let deps = null;
let timeOffsetMs = 0;
let timeCalibrated = false;

let exemptUntil = 0;
let prevSample = null; // { lat, lng, acc, ts, posTs }
let teleportStreak = 0;
let staticStreak = 0;
let isDriving = false;
let slowSince = 0;
let lastSpeedKmh = 0;

let sessionStrikes = 0;
let cheatLockUntil = 0;
let lastStrikeReason = "";
let droppedHits = 0;
const incomingHistory = new Map(); // fromUid -> [{ ts, dmg }]

export function initAntiCheat(options) {
  deps = options;
  resetAntiCheatSession();
}

export function resetAntiCheatSession() {
  exemptUntil = serverNow() + EXEMPT_MS;
  prevSample = null;
  teleportStreak = 0;
  staticStreak = 0;
  isDriving = false;
  slowSince = 0;
  lastSpeedKmh = 0;
  sessionStrikes = 0;
  cheatLockUntil = 0;
  lastStrikeReason = "";
  droppedHits = 0;
  incomingHistory.clear();
}

export function grantGpsExemption(ms = EXEMPT_MS) {
  exemptUntil = Math.max(exemptUntil, serverNow() + ms);
  prevSample = null;
  teleportStreak = 0;
  staticStreak = 0;
}

export function serverNow() {
  return Date.now() + timeOffsetMs;
}

export function isTimeCalibrated() {
  return timeCalibrated;
}

// 登入 syncSelf(true) 寫入 serverClock 後呼叫，僅多 1 次讀取
export async function calibrateServerTime(db, fb, uid) {
  if (!db || !fb || !uid) return;
  try {
    const ref = fb.doc(db, "players", uid);
    const snap = typeof fb.getDocFromServer === "function"
      ? await fb.getDocFromServer(ref)
      : await fb.getDoc(ref);
    if (!snap.exists()) return;
    const sc = snap.data()?.serverClock;
    if (sc && typeof sc.toMillis === "function") {
      const diff = sc.toMillis() - Date.now();
      timeOffsetMs = Math.abs(diff) < 3000 ? 0 : diff;
      timeCalibrated = true;
      if (Math.abs(diff) > 120000) {
        deps?.showToast?.("🕒 偵測到裝置時間偏差，已自動校正為伺服器時間", 2400);
      }
    }
  } catch (_) {}
}

function triggerStrike(reason) {
  const now = serverNow();
  sessionStrikes += 1;
  lastStrikeReason = reason;
  cheatLockUntil = Math.max(cheatLockUntil, now + WARN_LOCK_MS);

  const st = deps?.getState?.();
  if (st) {
    st.cheatFlags = (st.cheatFlags || 0) + 1;
    st.firing = false;
  }
  deps?.onStrike?.({ strikes: sessionStrikes, max: MAX_STRIKES, reason });

  if (sessionStrikes >= MAX_STRIKES) {
    deps?.onKick?.(`防作弊系統強制登出：${reason}（違規 ${sessionStrikes}/${MAX_STRIKES}）`);
  } else {
    deps?.showToast?.(`⛔ 警告 (${sessionStrikes}/${MAX_STRIKES})：${reason}，鎖槍 ${Math.round(WARN_LOCK_MS / 1000)}s`, 2800);
  }
}

export function evaluateGpsSample(pos) {
  const now = serverNow();
  const { latitude: lat, longitude: lng, accuracy: acc, speed } = pos.coords;
  const posTs = pos.timestamp || 0;

  if (acc === 0) {
    triggerStrike("異常定位 (accuracy=0)");
    return { accept: false, driving: isDriving, speedKmh: lastSpeedKmh };
  }

  // 登入／切回前景豁免期：只更新基準點，不判超速
  if (now < exemptUntil) {
    if (acc <= 80) prevSample = { lat, lng, acc, ts: now, posTs };
    return { accept: true, driving: isDriving, speedKmh: 0 };
  }

  // 高誤差樣本（隧道／室內漂移）略過速度與飛人檢查
  if (acc > MAX_VALID_ACC_M) {
    return { accept: true, driving: isDriving, speedKmh: lastSpeedKmh };
  }

  if (!prevSample) {
    prevSample = { lat, lng, acc, ts: now, posTs };
    return { accept: true, driving: isDriving, speedKmh: 0 };
  }

  const dt = (now - prevSample.ts) / 1000;
  if (dt < 0.4) {
    return { accept: true, driving: isDriving, speedKmh: lastSpeedKmh };
  }

  // 1) 假定位零抖動偵測（timestamp 前進但經緯度完全不動 + 整數高精度）
  if (
    posTs && prevSample.posTs && posTs > prevSample.posTs + 800 &&
    lat === prevSample.lat && lng === prevSample.lng &&
    Number.isInteger(acc) && acc <= 10
  ) {
    staticStreak += 1;
    if (staticStreak >= STATIC_STREAK_NEEDED) {
      staticStreak = 0;
      triggerStrike("疑似模擬定位（座標零抖動）");
    }
  } else if (lat !== prevSample.lat || lng !== prevSample.lng || !Number.isInteger(acc)) {
    staticStreak = 0;
  }

  // 2) 位移與速度計算
  const dm = deps.distMeters(prevSample.lat, prevSample.lng, lat, lng);
  const calcKmh = (dm / dt) * 3.6;
  const nativeKmh = (typeof speed === "number" && !Number.isNaN(speed) && speed >= 0)
    ? speed * 3.6
    : null;

  // 3) 疑似 GPS 飛人瞬移（> 180 km/h、高精度、至少跳 60m、連續 2 次）
  if (acc <= TELEPORT_MAX_ACC_M && dm >= TELEPORT_MIN_DIST_M && calcKmh > TELEPORT_KMH) {
    teleportStreak += 1;
    lastSpeedKmh = calcKmh;
    if (teleportStreak >= TELEPORT_STREAK_NEEDED) {
      teleportStreak = 0;
      prevSample = { lat, lng, acc, ts: now, posTs };
      triggerStrike(`異常高速瞬移 (${Math.round(calcKmh)} km/h)`);
    }
    return { accept: false, driving: isDriving, speedKmh: calcKmh };
  }
  teleportStreak = 0;

  // 4) 行車模式判定（≥ 60 km/h 鎖槍、不記違規；≤ 50 km/h 維持 2.5s 解鎖）
  let measuredKmh = 0;
  if (nativeKmh !== null && nativeKmh > 0.5) {
    measuredKmh = nativeKmh;
  } else if (dm >= 15) {
    measuredKmh = calcKmh;
  }
  lastSpeedKmh = lastSpeedKmh * 0.35 + measuredKmh * 0.65;

  if (!isDriving && measuredKmh >= DRIVE_LOCK_KMH) {
    isDriving = true;
    slowSince = 0;
    const st = deps?.getState?.();
    if (st) st.firing = false;
    deps?.showToast?.(`🚗 移動過快 (${Math.round(measuredKmh)} km/h)，已鎖定開火與撿包`, 2200);
  } else if (isDriving) {
    if (measuredKmh <= DRIVE_UNLOCK_KMH) {
      if (!slowSince) slowSince = now;
      if (now - slowSince >= DRIVE_UNLOCK_HOLD_MS) {
        isDriving = false;
        slowSince = 0;
        deps?.showToast?.("✅ 速度已降至安全範圍，解除行車鎖定", 1600);
      }
    } else {
      slowSince = 0;
    }
  }

  prevSample = { lat, lng, acc, ts: now, posTs };
  return { accept: true, driving: isDriving, speedKmh: lastSpeedKmh };
}

export function getActionLock(now = serverNow()) {
  if (now < cheatLockUntil) {
    const remSec = Math.max(1, Math.ceil((cheatLockUntil - now) / 1000));
    return {
      locked: true,
      type: "cheat",
      remSec,
      banner: `⛔ 防作弊警告 (${sessionStrikes}/${MAX_STRIKES}) · 鎖槍中 ${remSec}s`,
      toast: `⛔ 異常警告鎖槍中（剩 ${remSec}s）`,
    };
  }
  if (isDriving) {
    const spd = Math.max(DRIVE_LOCK_KMH, Math.round(lastSpeedKmh));
    return {
      locked: true,
      type: "drive",
      remSec: 0,
      banner: `🚗 行車模式 (${spd} km/h ≥ 60) · 已鎖定開火/投擲/撿包（不計違規）`,
      toast: `🚗 時速 ≥ ${DRIVE_LOCK_KMH} km/h 行車模式中，已暫時鎖定`,
    };
  }
  return { locked: false, type: null, remSec: 0, banner: "", toast: "" };
}

export function validateIncomingHit(hit, state, weapons) {
  if (!hit || typeof hit !== "object") { droppedHits++; return false; }
  if (hit.isSelf) return true; // 本機火箭自傷
  if (!hit.from || hit.from === state.uid) { droppedHits++; return false; }
  if (hit.weaponName === "__KILL_CONFIRM__") return true;

  const dmg = Number(hit.dmg || 0);
  const maxDmg = hit.weaponName === "火箭彈" ? MAX_ROCKET_HIT_DMG : MAX_SINGLE_HIT_DMG;
  if (!(dmg > 0) || dmg > maxDmg) { droppedHits++; return false; }

  // 射程合理性驗算（僅在本地有該敵人座標時檢查，加上雙方 GPS 誤差與寬容值）
  const enemy = state.enemies.get(hit.from);
  if (enemy && hit.weaponName !== "火箭彈") {
    const w = weapons.find((x) => x.name === hit.weaponName);
    if (w) {
      const dist = deps.distMeters(state.lat, state.lng, enemy.lat, enemy.lng);
      const maxAllowed = w.range + RANGE_TOLERANCE_M
        + Math.min(state.accuracy || 20, 60)
        + Math.min(enemy.accuracy || 20, 60);
      if (dist > maxAllowed) { droppedHits++; return false; }
    }
  }

  // 每秒累積 DPS 上限（滑動 1 秒視窗）
  const now = serverNow();
  const list = (incomingHistory.get(hit.from) || []).filter((r) => now - r.ts <= 1000);
  const sum = list.reduce((acc, r) => acc + r.dmg, 0);
  if (sum + dmg > MAX_DPS_PER_SEC) { droppedHits++; return false; }
  list.push({ ts: now, dmg });
  incomingHistory.set(hit.from, list);

  return true;
}

export function getAntiCheatStats() {
  return {
    speedKmh: Math.round(lastSpeedKmh),
    isDriving,
    strikes: sessionStrikes,
    maxStrikes: MAX_STRIKES,
    droppedHits,
    timeCalibrated,
    offsetSec: Math.round(timeOffsetMs / 1000),
    lastStrikeReason,
  };
}
