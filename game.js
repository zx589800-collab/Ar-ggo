// ==========================================================
// GLOBAL AR HUNT v7.9.1 3D - 模組化主邏輯（修復防多重登入）
// ==========================================================
const FIREBASE_CONFIG = {
  apiKey: "AIzaSyC1QRkAQxLVimw_xJfeUcgqZRzXiN45xIg",
  authDomain: "ar-ggo.firebaseapp.com",
  projectId: "ar-ggo",
  storageBucket: "ar-ggo.firebasestorage.app",
  messagingSenderId: "706225586807",
  appId: "1:706225586807:web:af7f6e44acd6e60a8afc72",
};

const VERSION = "v7.9.1 3D";
const RADAR_RANGE_M = 300;
const RESPAWN_MS = 5 * 60 * 1000;
const SHIELD_HIT_LOCK_MS = 3 * 60 * 1000;
const SHIELD_KILL_LOCK_MS = 5 * 60 * 1000;
const RIOT_MAX_HP = 300;
const RIOT_RESET_MS = 5 * 60 * 1000;
const GRENADE_MAX = 2;
const GRENADE_RANGE_M = 25;
const GRENADE_FUSE_MS = 1000; // 投出後 1 秒延遲引爆
const GRENADE_RESPAWN_MS = 2 * 60 * 1000;
const SMOKE_DURATION_MS = 14000;
const ROCKET_COST = 10;
const REVIVE_COST = 50;
const ROCKET_DAMAGE = 90;
const MEDKIT_PICKUP_M = 5;
const MEDKIT_HEAL = 40;
const ACTIVE_WINDOW_MS = 90000;
const SYNC_MOVE_MS = 4000;
const SYNC_IDLE_MS = 18000;
const BURST_FLUSH_MS = 320;
const RANK_CACHE_MS = 60000;
const FOV_H_DEG = 58;
const FOV_V_DEG = 46;
const SESSION_STORAGE_KEY = "ar_active_session";

const WEAPONS = [
  { id: "pistol", name: "手槍", range: 100, mag: 15, reloadMs: 1200, fireMs: 220, auto: false, minDmg: 1, maxDmg: 30, scopes: [1], baseSpread: 1.6, perShot: 1.9, maxSpread: 6.2, recover: 16 },
  { id: "smg", name: "衝鋒槍", range: 200, mag: 35, reloadMs: 1500, fireMs: 70, auto: true, minDmg: 1, maxDmg: 30, scopes: [1], baseSpread: 4.2, perShot: 1.65, maxSpread: 16.5, recover: 14.5 },
  { id: "rifle", name: "步槍", range: 400, mag: 30, reloadMs: 1800, fireMs: 135, auto: true, minDmg: 25, maxDmg: 70, scopes: [1, 2], baseSpread: 1.5, perShot: 1.15, maxSpread: 8.2, recover: 14 },
  { id: "lmg", name: "輕機槍", range: 300, mag: 50, reloadMs: 3000, fireMs: 120, auto: true, minDmg: 25, maxDmg: 70, scopes: [1], baseSpread: 3.6, perShot: 1.4, maxSpread: 14.5, recover: 9.5 },
  { id: "sniper", name: "狙擊槍", range: 800, mag: 5, reloadMs: 2500, fireMs: 900, auto: false, minDmg: 65, maxDmg: 100, scopes: [1, 4, 8], baseSpread: 5.2, perShot: 5.5, maxSpread: 13.5, recover: 8 },
];

// ── 安全 DOM 工具與手機端全域錯誤顯示 ──
const $ = (id) => document.getElementById(id);
const on = (id, ev, fn, opts) => {
  const el = $(id);
  if (el) el.addEventListener(ev, fn, opts);
};
const generateSessionId = () => `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

function reportBootError(msg) {
  const box = $("boot-error-box");
  if (!box) return;
  box.textContent = `⚠️ ${msg}`;
  box.classList.remove("hidden");
}

function clearBootError() {
  const box = $("boot-error-box");
  if (!box) return;
  box.textContent = "";
  box.classList.add("hidden");
}

window.addEventListener("error", (e) => {
  reportBootError(`偵測到程式錯誤：${e.message || "未知錯誤"} (第 ${e.lineno || "?"} 行)`);
});
window.addEventListener("unhandledrejection", (e) => {
  const reason = e.reason?.message || String(e.reason || "Promise 錯誤");
  reportBootError(`偵測到程式錯誤：${reason}`);
});

// ── 遊戲狀態 ──
const state = {
  inGame: false,
  mockPassed: false,
  fbReady: false,
  fb: null,
  db: null,
  auth: null,
  uid: null,
  sessionId: generateSessionId(),
  isGoogle: false,
  codename: "獵鷹-01",
  hp: 100,
  kills: 0,
  deaths: 0,
  points: 0,
  rockets: 0,
  revives: 0,
  floor: 1,
  deadUntil: 0,
  shieldOn: false,
  shieldLockUntil: 0,
  riotActive: false,
  riotHp: RIOT_MAX_HP,
  riotBrokenUntil: 0,
  riotPointerId: null,
  prevWeaponIdx: 2,
  weaponIdx: 2,
  ammo: WEAPONS.map((w) => w.mag),
  reloadingUntil: 0,
  scopeIdx: 0,
  spreadDeg: WEAPONS[2].baseSpread,
  firing: false,
  firePointerId: null,
  lastFireMs: 0,
  flashCount: GRENADE_MAX,
  smokeCount: GRENADE_MAX,
  flashRespawnAt: 0,
  smokeRespawnAt: 0,
  lat: 23.9769,
  lng: 121.6044,
  accuracy: 999,
  hasGps: false,
  lastGpsSample: null,
  heading: 0,
  pitch: 0,
  compassOffset: Number(localStorage.getItem("ar_compass_offset") || 0),
  sensorSrc: "待啟動",
  hasAbsOrient: false,
  sensorsBound: false,
  enemies: new Map(), // uid -> data + lerped lat/lng
  targetsEnabled: false,
  targets: [],
  medkits: [],
  flyingGrenades: [],
  smokes: [],
  tracers: [],
  flashAlpha: 0,
  hurtAlpha: 0,
  smokeFogAlpha: 0,
  // 省流量統計
  lastSyncMs: 0,
  lastSyncLat: null,
  lastSyncLng: null,
  stats: { skipped: 0, batched: 0, gpsDrop: 0 },
  burstQueue: new Map(),
  burstTimer: null,
  unsubs: [],
  rankCache: { ts: 0, rows: [] },
  // AI 磁吸
  aiEnabled: false,
  aiModel: null,
  aiLoading: false,
  aiBoxes: [],
  lastAiMs: 0,
  loginTs: 0,
};

// ── 基礎數學與地理函式 ──
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;
const normDeg = (d) => ((d % 360) + 360) % 360;
const diffDeg = (a, b) => {
  let d = ((a - b + 540) % 360) - 180;
  return d < -180 ? d + 360 : d;
};

function distMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s));
}

function bearingDeg(lat1, lng1, lat2, lng2) {
  const y = Math.sin(toRad(lng2 - lng1)) * Math.cos(toRad(lat2));
  const x = Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) - Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(toRad(lng2 - lng1));
  return normDeg(toDeg(Math.atan2(y, x)));
}

function offsetLatLng(lat, lng, distM, bearDeg) {
  const R = 6371000;
  const br = toRad(bearDeg);
  const dLat = (distM * Math.cos(br)) / R;
  const dLng = (distM * Math.sin(br)) / (R * Math.cos(toRad(lat)));
  return { lat: lat + toDeg(dLat), lng: lng + toDeg(dLng) };
}

function fmtMMSS(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = String(Math.floor(s / 60)).padStart(2, "0");
  const r = String(s % 60).padStart(2, "0");
  return `${m}:${r}`;
}

function cardinal(deg) {
  const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return dirs[Math.round(normDeg(deg) / 45) % 8];
}

function showToast(text, duration = 2000) {
  const box = $("toast-box");
  if (!box) return;
  const el = document.createElement("div");
  el.className = "toast-item";
  el.textContent = text;
  box.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// ── 簡易 Web Audio 戰術音效 ──
let audioCtx = null;
function playTone(type) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    if (type === "shot") {
      osc.type = "sawtooth";
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(48, now + 0.07);
      gain.gain.setValueAtTime(0.16, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.08);
      osc.start(now); osc.stop(now + 0.08);
    } else if (type === "throw") {
      osc.type = "triangle";
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.start(now); osc.stop(now + 0.15);
    } else if (type === "flash") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(2800, now);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 1.4);
      osc.start(now); osc.stop(now + 1.4);
    } else if (type === "boom") {
      osc.type = "square";
      osc.frequency.setValueAtTime(110, now);
      osc.frequency.exponentialRampToValueAtTime(28, now + 0.35);
      gain.gain.setValueAtTime(0.24, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
      osc.start(now); osc.stop(now + 0.36);
    } else if (type === "hit") {
      osc.type = "sine";
      osc.frequency.setValueAtTime(920, now);
      gain.gain.setValueAtTime(0.1, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.start(now); osc.stop(now + 0.05);
    }
  } catch (_) {}
}

// ── 1. 獨立反假造定位檢測（4 秒強制逾時，絕不卡死） ──
let mockTimer = null;
function setLoginButtonsEnabled() {
  const ok = state.mockPassed && state.fbReady;
  if ($("btn-guest-login")) $("btn-guest-login").disabled = !ok;
  if ($("btn-google-login")) $("btn-google-login").disabled = !ok;
}

function finishMockCheck(status, title, sub) {
  if (mockTimer) { clearTimeout(mockTimer); mockTimer = null; }
  const box = $("mock-box");
  if (box) {
    box.classList.remove("checking", "pass", "fail");
    box.classList.add(status);
  }
  if ($("mock-title")) $("mock-title").textContent = title;
  if ($("mock-sub")) $("mock-sub").textContent = sub;
  state.mockPassed = status === "pass";
  setLoginButtonsEnabled();
}

function runAntiMockGpsCheck() {
  try {
    if (mockTimer) clearTimeout(mockTimer);
    state.mockPassed = false;
    setLoginButtonsEnabled();
    const box = $("mock-box");
    if (box) {
      box.classList.remove("pass", "fail");
      box.classList.add("checking");
    }
    if ($("mock-title")) $("mock-title").textContent = "🛡️ 反假造定位檢測：偵測中…";
    if ($("mock-sub")) $("mock-sub").textContent = "正在驗證裝置真實 GPS 訊號（最慢 4 秒完成）";

    mockTimer = setTimeout(() => {
      finishMockCheck("pass", "✅ 定位檢測通過（室內備援）", "GPS 訊號較弱，已允許部署並持續於背景修正");
    }, 4000);

    if (!navigator.geolocation) {
      finishMockCheck("pass", "✅ 定位檢測通過（無 GPS 模組）", "瀏覽器未提供定位介面，改用預設測試座標");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const acc = pos.coords.accuracy;
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        if (acc === 0) {
          finishMockCheck("fail", "⛔ 偵測到異常定位 (accuracy=0)", "請關閉模擬定位軟體後點「重新檢測」");
          return;
        }
        const now = Date.now();
        if (state.lastGpsSample) {
          const dt = (now - state.lastGpsSample.ts) / 1000;
          const dm = distMeters(state.lastGpsSample.lat, state.lastGpsSample.lng, lat, lng);
          if (dt > 0.2 && dm / dt > 120 && acc < 25) {
            finishMockCheck("fail", "⛔ 偵測到高速瞬移定位", "疑似假造 GPS，請關閉後重新檢測");
            return;
          }
        }
        state.lastGpsSample = { lat, lng, ts: now };
        state.lat = lat;
        state.lng = lng;
        state.accuracy = acc;
        state.hasGps = true;
        finishMockCheck("pass", `✅ 反假造定位通過 (±${Math.round(acc)}m)`, "裝置真實訊號驗證完成，可以部署");
      },
      () => {
        finishMockCheck("pass", "✅ 定位檢測通過（待授權/室內）", "尚未取得衛星鎖定，進場後將持續嘗試定位");
      },
      { enableHighAccuracy: true, timeout: 3600, maximumAge: 5000 }
    );
  } catch (err) {
    reportBootError(`反假造定位例外：${err.message}`);
    finishMockCheck("pass", "✅ 定位檢測通過（安全降級）", "已啟用防呆模式");
  }
}

// ── 2. 非同步安全載入 Firebase ──
async function initFirebase() {
  const pill = $("server-pill");
  const txt = $("server-pill-text");
  if (!FIREBASE_CONFIG.apiKey || FIREBASE_CONFIG.apiKey.startsWith("PASTE_")) {
    pill?.classList.add("error");
    if (txt) txt.textContent = `GLOBAL SERVER ${VERSION} · 尚未填入 FIREBASE 金鑰`;
    reportBootError("請在 game.js 最上方填入原本 index.html 的 apiKey / messagingSenderId / appId");
    return;
  }

  try {
    const [appMod, authMod, fsMod] = await Promise.all([
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js"),
      import("https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js"),
    ]);
    const app = appMod.initializeApp(FIREBASE_CONFIG);
    state.auth = authMod.getAuth(app);
    state.db = fsMod.getFirestore(app);
    state.fb = { ...authMod, ...fsMod };
    state.fbReady = true;
    pill?.classList.add("online");
    if (txt) txt.textContent = `GLOBAL SERVER ${VERSION} · ONLINE`;
    setLoginButtonsEnabled();
  } catch (err) {
    pill?.classList.add("error");
    if (txt) txt.textContent = `GLOBAL SERVER ${VERSION} · OFFLINE`;
    reportBootError(`Firebase 載入失敗：${err.message}`);
  }
}

// ── 3. 感測器（3D 旋轉矩陣防抖羅盤 + GPS 高誤差濾波） ──
function computeCompassFromEuler(alpha, beta, gamma) {
  const _x = toRad(beta || 0);
  const _y = toRad(gamma || 0);
  const _z = toRad(alpha || 0);
  const cX = Math.cos(_x), sX = Math.sin(_x);
  const cY = Math.cos(_y), sY = Math.sin(_y);
  const cZ = Math.cos(_z), sZ = Math.sin(_z);
  const Vx = -cZ * sY - sZ * sX * cY;
  const Vy = -sZ * sY + cZ * sX * cY;
  const Vz = -cX * cY;
  let heading = toDeg(Math.atan2(Vx, Vy));
  if (heading < 0) heading += 360;
  const pitch = toDeg(Math.asin(clamp(-Vz, -1, 1)));
  return { heading, pitch };
}

function handleOrientation(e, isAbs) {
  if (!isAbs && state.hasAbsOrient) return;
  let h = null;
  let p = 0;
  if (typeof e.webkitCompassHeading === "number") {
    h = e.webkitCompassHeading;
    p = clamp((e.beta || 90) - 90, -75, 75);
    state.sensorSrc = "iOS Compass";
  } else if (typeof e.alpha === "number") {
    if (isAbs) state.hasAbsOrient = true;
    const res = computeCompassFromEuler(e.alpha, e.beta, e.gamma);
    h = res.heading;
    p = clamp(res.pitch, -75, 75);
    state.sensorSrc = isAbs ? "Absolute 3D" : "Relative 3D";
  }
  if (h === null || Number.isNaN(h)) return;
  const targetH = normDeg(h + state.compassOffset);
  const delta = diffDeg(targetH, state.heading);
  state.heading = normDeg(state.heading + delta * 0.22);
  state.pitch = state.pitch + (p - state.pitch) * 0.22;
}

async function startSensorsAndCamera() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false,
    });
    const video = $("cam-video");
    if (video) video.srcObject = stream;
  } catch (_) {
    showToast("⚠️ 無法開啟後置鏡頭，改為黑底戰術模式");
  }

  if (state.sensorsBound) return;
  state.sensorsBound = true;

  try {
    if (typeof DeviceOrientationEvent?.requestPermission === "function") {
      await DeviceOrientationEvent.requestPermission().catch(() => {});
    }
    window.addEventListener("deviceorientationabsolute", (e) => handleOrientation(e, true), true);
    window.addEventListener("deviceorientation", (e) => handleOrientation(e, false), true);
  } catch (_) {}

  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude: lat, longitude: lng, accuracy: acc } = pos.coords;
        if (acc === 0) return;
        if (state.hasGps) {
          const rejectLimit = state.accuracy <= 18 ? 35 : 80;
          if (acc > rejectLimit) {
            state.stats.gpsDrop++;
            return;
          }
          const dm = distMeters(state.lat, state.lng, lat, lng);
          if (dm < 1.2 && acc > 12) return;
          const wNew = 1 / Math.max(acc, 4);
          const wOld = 1 / Math.max(state.accuracy, 4);
          const ratio = clamp(wNew / (wNew + wOld), 0.18, 0.72);
          state.lat += (lat - state.lat) * ratio;
          state.lng += (lng - state.lng) * ratio;
          state.accuracy = state.accuracy * (1 - ratio) + acc * ratio;
        } else {
          state.lat = lat;
          state.lng = lng;
          state.accuracy = acc;
          state.hasGps = true;
          spawnMedkits();
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 10000 }
    );
  }
}

// ── 4. 雲端同步（省流量 ＋ 穩定防多重登入） ──
async function syncSelf(force = false) {
  if (!state.inGame || !state.db || !state.uid) return;
  if (!force && document.hidden) {
    state.stats.skipped++;
    return;
  }
  const now = Date.now();
  const elapsed = now - state.lastSyncMs;
  const moved = state.lastSyncLat == null ? 999 : distMeters(state.lastSyncLat, state.lastSyncLng, state.lat, state.lng);
  if (!force) {
    if (moved > 2 && elapsed < SYNC_MOVE_MS) { state.stats.skipped++; return; }
    if (moved <= 2 && elapsed < SYNC_IDLE_MS) { state.stats.skipped++; return; }
  }
  state.lastSyncMs = now;
  state.lastSyncLat = state.lat;
  state.lastSyncLng = state.lng;

  const { doc, setDoc } = state.fb;
  try {
    await setDoc(doc(state.db, "players", state.uid), {
      uid: state.uid,
      sessionId: state.sessionId,
      codename: state.codename,
      lat: state.lat,
      lng: state.lng,
      accuracy: Math.round(state.accuracy),
      floor: state.floor,
      hp: state.hp,
      kills: state.kills,
      deaths: state.deaths,
      points: state.points,
      rockets: state.rockets,
      revives: state.revives,
      shieldOn: state.shieldOn,
      shieldLockUntil: state.shieldLockUntil,
      riotActive: state.riotActive,
      riotHp: state.riotHp,
      riotBrokenUntil: state.riotBrokenUntil,
      deadUntil: state.deadUntil,
      online: true,
      lastSeenMs: now,
    }, { merge: true });
  } catch (_) {}
}

function attachListeners() {
  detachListeners();
  const { collection, query, where, onSnapshot, deleteDoc, doc } = state.fb;
  const cutoff = Date.now() - ACTIVE_WINDOW_MS;

  // 0) 專屬防多重登入監聽（只監聽自己這筆文件，略過本地快取與待寫入）
  const selfRef = doc(state.db, "players", state.uid);
  state.unsubs.push(onSnapshot(selfRef, (snap) => {
    if (!state.inGame || !snap.exists() || snap.metadata.hasPendingWrites || snap.metadata.fromCache) return;
    const d = snap.data();
    if (d?.sessionId && d.sessionId !== state.sessionId) {
      logoutGame(true, "此帳號已在其他裝置登入，你已被強制登出。");
    }
  }, () => {}));

  // 1) 僅監聽近期活躍玩家（免複合索引）
  const qPlayers = query(collection(state.db, "players"), where("lastSeenMs", ">=", cutoff));
  state.unsubs.push(onSnapshot(qPlayers, (snap) => {
    const now = Date.now();
    snap.docChanges().forEach((chg) => {
      const d = chg.doc.data();
      if (!d?.uid || d.uid === state.uid) return;
      if (chg.type === "removed" || !d.online || now - (d.lastSeenMs || 0) > ACTIVE_WINDOW_MS) {
        state.enemies.delete(d.uid);
        return;
      }
      const prev = state.enemies.get(d.uid);
      state.enemies.set(d.uid, {
        ...d,
        dispLat: prev ? prev.dispLat : d.lat,
        dispLng: prev ? prev.dispLng : d.lng,
      });
    });
  }, () => {}));

  // 2) 專屬命中收件匣（讀完即刪）
  const inboxRef = collection(state.db, "players", state.uid, "inbox");
  state.unsubs.push(onSnapshot(inboxRef, (snap) => {
    snap.docChanges().forEach((chg) => {
      if (chg.type !== "added") return;
      const d = chg.doc.data();
      applyIncomingHit(d);
      deleteDoc(doc(state.db, "players", state.uid, "inbox", chg.doc.id)).catch(() => {});
    });
  }, () => {}));

  // 3) 區域事件（僅抓登入前 18 秒內，0 舊檔讀取）
  const evCutoff = state.loginTs - 18000;
  const qEvents = query(collection(state.db, "events"), where("ts", ">=", evCutoff));
  state.unsubs.push(onSnapshot(qEvents, (snap) => {
    snap.docChanges().forEach((chg) => {
      if (chg.type !== "added") return;
      const ev = chg.doc.data();
      if (!ev || ev.from === state.uid) return;
      handleRemoteEvent(ev);
    });
  }, () => {}));
}

function detachListeners() {
  state.unsubs.forEach((u) => { try { u(); } catch (_) {} });
  state.unsubs = [];
}

function queueHitToEnemy(targetUid, dmg, weaponName, isBurst, isLethal) {
  if (!state.db) return;
  if (!isBurst || isLethal) {
    sendHitDoc(targetUid, dmg, weaponName);
    return;
  }
  const prev = state.burstQueue.get(targetUid) || { dmg: 0, weaponName, count: 0 };
  prev.dmg += dmg;
  prev.count += 1;
  state.burstQueue.set(targetUid, prev);
  if (prev.count > 1) state.stats.batched++;
  if (!state.burstTimer) {
    state.burstTimer = setTimeout(flushBurstQueue, BURST_FLUSH_MS);
  }
}

function flushBurstQueue() {
  if (state.burstTimer) { clearTimeout(state.burstTimer); state.burstTimer = null; }
  state.burstQueue.forEach((v, targetUid) => {
    sendHitDoc(targetUid, v.dmg, v.weaponName);
  });
  state.burstQueue.clear();
}

async function sendHitDoc(targetUid, dmg, weaponName) {
  try {
    const { collection, addDoc } = state.fb;
    await addDoc(collection(state.db, "players", targetUid, "inbox"), {
      from: state.uid,
      fromName: state.codename,
      dmg: Math.round(dmg),
      weaponName,
      ts: Date.now(),
    });
  } catch (_) {}
}

async function broadcastEvent(payload) {
  try {
    const { collection, addDoc } = state.fb;
    await addDoc(collection(state.db, "events"), {
      ...payload,
      from: state.uid,
      fromName: state.codename,
      ts: Date.now(),
    });
  } catch (_) {}
}

function applyIncomingHit(hit) {
  const now = Date.now();
  if (hit.weaponName === "__KILL_CONFIRM__") {
    state.kills += 1;
    state.points += 1;
    state.shieldOn = false;
    state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_KILL_LOCK_MS);
    showToast("🎯 擊殺確認！積分 +1（保護裝置鎖定 5 分鐘）", 2600);
    updateHudDom();
    syncSelf(true);
    return;
  }

  if (now < state.deadUntil) return;
  if (state.shieldOn) {
    showToast(`🛡️ 保護裝置抵擋了 ${hit.fromName || "敵人"} 的攻擊`);
    return;
  }
  let dmg = Number(hit.dmg || 0);
  if (dmg <= 0) return;

  if (state.riotActive && state.riotHp > 0 && now >= state.riotBrokenUntil) {
    const absorbed = Math.min(state.riotHp, dmg);
    state.riotHp -= absorbed;
    dmg -= absorbed;
    if (state.riotHp <= 0) {
      state.riotHp = 0;
      state.riotBrokenUntil = now + RIOT_RESET_MS;
      releaseRiotShield();
      showToast("💥 防爆盾破甲！5 分鐘後重置");
      playTone("boom");
    } else {
      showToast(`🛡️ 防爆盾吸收 ${absorbed} 傷害（剩 ${state.riotHp}）`, 1000);
    }
  }

  if (dmg > 0) {
    state.hp = Math.max(0, state.hp - dmg);
    state.hurtAlpha = 0.85;
    if (state.hp <= 0) {
      state.deaths += 1;
      state.deadUntil = now + RESPAWN_MS;
      state.shieldOn = false;
      releaseRiotShield();
      showToast(`💀 你被 ${hit.fromName || "敵人"} 擊倒！`);
      if (hit.from) {
        sendHitDoc(hit.from, 0, "__KILL_CONFIRM__");
      }
    }
  }
  updateHudDom();
  syncSelf(true);
}

// ── 5. 投擲物（1 秒延遲引爆 + 拋物線） ──
function throwGrenade(type) {
  const now = Date.now();
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟時無法使用戰術裝備"); return; }
  if (now < state.deadUntil) return;

  if (type === "flash") {
    if (state.flashCount <= 0) { showToast("⚡ 閃光彈冷卻中"); return; }
    state.flashCount -= 1;
    if (state.flashCount === 0) state.flashRespawnAt = now + GRENADE_RESPAWN_MS;
  } else if (type === "smoke") {
    if (state.smokeCount <= 0) { showToast("💨 煙霧彈冷卻中"); return; }
    state.smokeCount -= 1;
    if (state.smokeCount === 0) state.smokeRespawnAt = now + GRENADE_RESPAWN_MS;
  }

  const dist = clamp(16 + state.pitch * 0.2, 8, GRENADE_RANGE_M);
  const dest = offsetLatLng(state.lat, state.lng, dist, state.heading);
  const detonateAt = now + GRENADE_FUSE_MS;
  state.flyingGrenades.push({
    type,
    fromLat: state.lat,
    fromLng: state.lng,
    lat: dest.lat,
    lng: dest.lng,
    startMs: now,
    detonateAt,
    mine: true,
  });
  playTone("throw");
  showToast(type === "flash" ? "⚡ 閃光彈投出！1 秒後引爆" : "💨 煙霧彈投出！1 秒後展開", 1000);
  broadcastEvent({ type, lat: dest.lat, lng: dest.lng, fromLat: state.lat, fromLng: state.lng, detonateAt });
  updateHudDom();
}

function handleRemoteEvent(ev) {
  const now = Date.now();
  if (ev.type === "rocket") {
    const d = distMeters(state.lat, state.lng, ev.lat, ev.lng);
    if (d <= 15) {
      playTone("boom");
      applyIncomingHit({ from: ev.from, fromName: ev.fromName, dmg: ROCKET_DAMAGE, weaponName: "火箭彈" });
    }
    return;
  }
  if (ev.type === "flash" || ev.type === "smoke") {
    const d = distMeters(state.lat, state.lng, ev.lat, ev.lng);
    const detAt = ev.detonateAt || (ev.ts + GRENADE_FUSE_MS);
    if (detAt > now) {
      state.flyingGrenades.push({
        type: ev.type,
        fromLat: ev.fromLat || ev.lat,
        fromLng: ev.fromLng || ev.lng,
        lat: ev.lat,
        lng: ev.lng,
        startMs: ev.ts || now,
        detonateAt: detAt,
        mine: false,
      });
      if (ev.type === "flash" && d <= GRENADE_RANGE_M) {
        showToast("⚠️ 閃光彈飛入！快背對！", 1100);
      }
    } else if (ev.type === "smoke" && now - detAt < SMOKE_DURATION_MS) {
      state.smokes.push({ lat: ev.lat, lng: ev.lng, endMs: detAt + SMOKE_DURATION_MS });
    }
  }
}

function detonateGrenade(g) {
  const now = Date.now();
  const d = distMeters(state.lat, state.lng, g.lat, g.lng);
  if (g.type === "smoke") {
    state.smokes.push({ lat: g.lat, lng: g.lng, endMs: now + SMOKE_DURATION_MS });
    if (d <= 40) playTone("throw");
  } else if (g.type === "flash") {
    if (d <= GRENADE_RANGE_M) {
      const br = bearingDeg(state.lat, state.lng, g.lat, g.lng);
      const ang = Math.abs(diffDeg(br, state.heading));
      if (ang <= 90) {
        state.flashAlpha = 1;
        playTone("flash");
        showToast("⚡ 遭到閃光致盲！", 1500);
      } else {
        showToast("😎 成功背對閃避閃光彈！", 1200);
      }
    }
  }
}

function fireRocket() {
  const now = Date.now();
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟時無法發射火箭"); return; }
  if (now < state.deadUntil) return;
  if (state.rockets <= 0) { showToast("🚀 沒有火箭彈，請至商店購買"); return; }
  state.rockets -= 1;
  const dest = offsetLatLng(state.lat, state.lng, 22, state.heading);
  playTone("boom");
  showToast("🚀 火箭彈發射！");
  broadcastEvent({ type: "rocket", lat: dest.lat, lng: dest.lng });
  state.targets.forEach((t) => {
    if (distMeters(dest.lat, dest.lng, t.lat, t.lng) <= 18) damageTestTarget(t, ROCKET_DAMAGE);
  });
  updateHudDom();
  syncSelf(true);
}

// ── 6. 槍械、換彈、散佈與射擊 ──
function selectWeapon(idx) {
  if (state.riotActive && idx !== 0) {
    showToast("🛡️ 舉盾時僅限使用手槍");
    return;
  }
  state.weaponIdx = idx;
  state.scopeIdx = 0;
  state.reloadingUntil = 0;
  state.spreadDeg = WEAPONS[idx].baseSpread;
  updateWeaponStrip();
  updateHudDom();
}

function startReload() {
  const now = Date.now();
  const w = WEAPONS[state.weaponIdx];
  if (state.reloadingUntil > now || state.ammo[state.weaponIdx] >= w.mag) return;
  state.reloadingUntil = now + w.reloadMs;
  showToast(`🔄 ${w.name} 換彈中 (${(w.reloadMs / 1000).toFixed(1)}s)`, w.reloadMs);
}

function cycleScope() {
  const w = WEAPONS[state.weaponIdx];
  if (w.scopes.length <= 1) {
    showToast(`${w.name} 無倍鏡可切換`, 900);
    return;
  }
  state.scopeIdx = (state.scopeIdx + 1) % w.scopes.length;
  updateHudDom();
}

function currentZoom() {
  const w = WEAPONS[state.weaponIdx];
  return w.scopes[state.scopeIdx] || 1;
}

function tryFireShot() {
  const now = Date.now();
  if (!state.inGame || now < state.deadUntil) return;
  if (state.shieldOn) { showToast("🛡️ 保護裝置開啟中，已鎖定開火", 900); state.firing = false; return; }
  const w = WEAPONS[state.weaponIdx];
  if (now - state.lastFireMs < w.fireMs) return;
  if (state.reloadingUntil > now) return;
  if (state.ammo[state.weaponIdx] <= 0) {
    startReload();
    state.firing = false;
    return;
  }

  state.lastFireMs = now;
  state.ammo[state.weaponIdx] -= 1;
  playTone("shot");

  const canvas = $("ar-canvas");
  const cw = canvas?.clientWidth || window.innerWidth;
  const ch = canvas?.clientHeight || window.innerHeight;
  const zoom = currentZoom();
  const effectiveSpread = zoom > 1 ? state.spreadDeg * (w.id === "sniper" ? 0.08 : 0.38) : state.spreadDeg;
  const pxPerDeg = cw / (FOV_H_DEG / zoom);
  const spreadPx = effectiveSpread * pxPerDeg;

  const r = Math.sqrt(Math.random()) * spreadPx;
  const theta = Math.random() * Math.PI * 2;
  const impactX = cw / 2 + Math.cos(theta) * r;
  const impactY = ch / 2 + Math.sin(theta) * r;

  state.spreadDeg = Math.min(w.maxSpread, state.spreadDeg + w.perShot);

  let hitColor = "#facc15";
  let hitLabel = "MISS";
  const allTargets = getProjectedTargets(cw, ch, zoom);
  for (const t of allTargets) {
    if (t.dist > w.range || t.dead) continue;
    const hitW = Math.max(t.w, 16);
    const hitH = Math.max(t.h, 22);
    if (Math.abs(impactX - t.sx) <= hitW / 2 && Math.abs(impactY - t.sy) <= hitH / 2) {
      const ratio = 1 - clamp(t.dist / w.range, 0, 1);
      const dmg = Math.round(w.minDmg + (w.maxDmg - w.minDmg) * ratio);
      if (t.isTest) {
        const res = damageTestTarget(t.raw, dmg);
        hitColor = res.shielded ? "#38bdf8" : "#ff4d5e";
        hitLabel = res.shielded ? `🛡️ -${dmg}` : `-${dmg}`;
      } else if (t.raw.shieldOn) {
        hitColor = "#38bdf8";
        hitLabel = "IMMUNE";
      } else {
        hitColor = t.raw.riotActive && (t.raw.riotHp || 0) > 0 ? "#38bdf8" : "#ff4d5e";
        hitLabel = `-${dmg}`;
        state.shieldLockUntil = Math.max(state.shieldLockUntil, now + SHIELD_HIT_LOCK_MS);
        const lethal = (t.raw.hp || 100) <= dmg && !(t.raw.riotActive && (t.raw.riotHp || 0) > 0);
        queueHitToEnemy(t.raw.uid, dmg, w.name, w.auto, lethal);
      }
      playTone("hit");
      break;
    }
  }

  state.tracers.push({ x1: cw / 2, y1: ch * 0.82, x2: impactX, y2: impactY, color: hitColor, label: hitLabel, endMs: now + 220 });
  if (state.ammo[state.weaponIdx] === 0) startReload();
  updateWeaponStrip();
  updateHudDom();
}

// ── 7. 雙重護盾控制 ──
function holdRiotShield(pointerId) {
  const now = Date.now();
  if (now < state.deadUntil) return;
  if (now < state.riotBrokenUntil) {
    showToast(`🛡️ 防爆盾重置中（剩 ${fmtMMSS(state.riotBrokenUntil - now)}）`, 1000);
    return;
  }
  if (state.riotActive) return;
  state.riotPointerId = pointerId;
  state.riotActive = true;
  state.prevWeaponIdx = state.weaponIdx;
  if (state.weaponIdx !== 0) {
    state.weaponIdx = 0;
    state.scopeIdx = 0;
    state.spreadDeg = WEAPONS[0].baseSpread;
  }
  updateWeaponStrip();
  updateHudDom();
  syncSelf(true);
}

function releaseRiotShield() {
  if (!state.riotActive) return;
  state.riotActive = false;
  state.riotPointerId = null;
  if (state.prevWeaponIdx !== 0) {
    state.weaponIdx = state.prevWeaponIdx;
    state.spreadDeg = WEAPONS[state.weaponIdx].baseSpread;
  }
  updateWeaponStrip();
  updateHudDom();
  syncSelf(true);
}

function toggleProtectionShield() {
  const now = Date.now();
  if (now < state.deadUntil) return;
  if (!state.shieldOn && now < state.shieldLockUntil) {
    showToast(`🔒 保護裝置鎖定中（剩 ${fmtMMSS(state.shieldLockUntil - now)}）`, 1400);
    return;
  }
  state.shieldOn = !state.shieldOn;
  if (state.shieldOn) state.firing = false;
  updateHudDom();
  syncSelf(true);
}

// ── 8. 測試標靶與 3D 醫療包 ──
function spawnTestTargets() {
  const configs = [
    { id: "t1", codename: "標靶-近", dist: 18, bear: state.heading, riot: false },
    { id: "t2", codename: "標靶-盾", dist: 36, bear: normDeg(state.heading + 18), riot: true },
    { id: "t3", codename: "標靶-遠", dist: 95, bear: normDeg(state.heading - 20), riot: false },
  ];
  state.targets = configs.map((c) => {
    const p = offsetLatLng(state.lat, state.lng, c.dist, c.bear);
    return { ...c, lat: p.lat, lng: p.lng, hp: 100, riotActive: c.riot, riotHp: c.riot ? 300 : 0, floor: state.floor };
  });
}

function damageTestTarget(t, dmg) {
  let shielded = false;
  if (t.riotActive && t.riotHp > 0) {
    const ab = Math.min(t.riotHp, dmg);
    t.riotHp -= ab;
    dmg -= ab;
    shielded = true;
    if (t.riotHp <= 0) {
      t.riotActive = false;
      showToast(`💥 ${t.codename} 破盾！`, 1100);
    }
  }
  if (dmg > 0) {
    t.hp -= dmg;
    if (t.hp <= 0) {
      showToast(`🎯 擊倒 ${t.codename}（測試不計懲罰）`, 1200);
      t.hp = 100;
      if (t.riot) { t.riotActive = true; t.riotHp = 300; }
    }
  }
  return { shielded };
}

function spawnMedkits() {
  state.medkits = [
    offsetLatLng(state.lat, state.lng, 4.2, normDeg(state.heading + 22)),
    offsetLatLng(state.lat, state.lng, 28, normDeg(state.heading - 50)),
  ].map((p, i) => ({ id: `med_${i}`, lat: p.lat, lng: p.lng }));
}

function pickupNearestMedkit() {
  const idx = state.medkits.findIndex((m) => distMeters(state.lat, state.lng, m.lat, m.lng) <= MEDKIT_PICKUP_M);
  if (idx === -1) return;
  state.hp = Math.min(100, state.hp + MEDKIT_HEAL);
  const respawn = offsetLatLng(state.lat, state.lng, 18 + Math.random() * 25, Math.random() * 360);
  state.medkits[idx] = { id: `med_${Date.now()}`, lat: respawn.lat, lng: respawn.lng };
  showToast(`💚 回復 +${MEDKIT_HEAL} HP`);
  updateHudDom();
  syncSelf(true);
}

// ── 9. 本機端人形 AI 視覺磁吸（選配） ──
async function toggleAiMagnet(enabled) {
  state.aiEnabled = enabled;
  const st = $("ai-status");
  if (!enabled) {
    state.aiBoxes = [];
    if (st) st.textContent = "狀態：已關閉（預設省電）";
    return;
  }
  if (state.aiModel) {
    if (st) st.textContent = "狀態：運作中（約 4.5 FPS · 純本機運算）";
    return;
  }
  if (state.aiLoading) return;
  state.aiLoading = true;
  if (st) st.textContent = "狀態：正在載入輕量模型…";
  try {
    await loadScript("https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js");
    await loadScript("https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js");
    state.aiModel = await window.cocoSsd.load({ base: "lite_mobilenet_v2" });
    if (st) st.textContent = "狀態：運作中（約 4.5 FPS · 純本機運算）";
    showToast("🤖 人形 AI 磁吸已啟用");
  } catch (err) {
    state.aiEnabled = false;
    if ($("chk-ai")) $("chk-ai").checked = false;
    if (st) st.textContent = `狀態：載入失敗 (${err.message})`;
  } finally {
    state.aiLoading = false;
  }
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) { res(); return; }
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error("腳本下載失敗"));
    document.head.appendChild(s);
  });
}

async function stepAiDetect(now) {
  if (!state.aiEnabled || !state.aiModel || now - state.lastAiMs < 220) return;
  const video = $("cam-video");
  if (!video || video.readyState < 2 || !video.videoWidth) return;
  state.lastAiMs = now;
  try {
    const preds = await state.aiModel.detect(video);
    state.aiBoxes = preds
      .filter((p) => p.class === "person" && p.score >= 0.48)
      .map((p) => ({
        x: p.bbox[0] / video.videoWidth,
        y: p.bbox[1] / video.videoHeight,
        w: p.bbox[2] / video.videoWidth,
        h: p.bbox[3] / video.videoHeight,
      }));
  } catch (_) {}
}

// ── 10. AR 投影與主迴圈 ──
function projectGeo(lat, lng, floorDiff, cw, ch, zoom) {
  const dist = distMeters(state.lat, state.lng, lat, lng);
  const br = bearingDeg(state.lat, state.lng, lat, lng);
  const dH = diffDeg(br, state.heading);
  const altDeg = toDeg(Math.atan2(floorDiff * 3.2, Math.max(dist, 1)));
  const dV = altDeg - state.pitch;
  const sx = cw / 2 + (dH / (FOV_H_DEG / zoom)) * cw;
  const sy = ch / 2 - (dV / (FOV_V_DEG / zoom)) * ch;
  return { dist, dH, dV, sx, sy, visible: Math.abs(dH) < (FOV_H_DEG / zoom) * 0.75 };
}

function getProjectedTargets(cw, ch, zoom) {
  const list = [];
  const now = Date.now();
  const pushOne = (raw, isTest) => {
    const lat = isTest ? raw.lat : (raw.dispLat ?? raw.lat);
    const lng = isTest ? raw.lng : (raw.dispLng ?? raw.lng);
    const p = projectGeo(lat, lng, (raw.floor || 1) - state.floor, cw, ch, zoom);
    if (!p.visible) return;
    const scale = clamp(14 / Math.max(p.dist, 2), 0.14, 1) * Math.min(zoom, 2.2);
    let w = clamp(76 * scale, 11, 76);
    let h = clamp(102 * scale, 15, 102);
    let sx = p.sx;
    let sy = p.sy;
    let aiSnapped = false;

    if (state.aiEnabled && state.aiBoxes.length && p.dist <= 55 * Math.sqrt(zoom) && Math.abs(p.dH) <= 24) {
      let best = null;
      let bestDist = 160;
      for (const b of state.aiBoxes) {
        const bx = (b.x + b.w / 2) * cw;
        const by = (b.y + b.h * 0.38) * ch;
        const dd = Math.hypot(bx - p.sx, by - p.sy);
        if (dd < bestDist) { bestDist = dd; best = { bx, by, bw: b.w * cw, bh: b.h * ch }; }
      }
      if (best) {
        sx = best.bx;
        sy = best.by;
        w = clamp(best.bw * 0.72, 16, 86);
        h = clamp(best.bh * 0.75, 22, 114);
        aiSnapped = true;
      }
    }
    list.push({ raw, isTest, ...p, sx, sy, w, h, aiSnapped, dead: !isTest && (raw.deadUntil || 0) > now });
  };

  state.enemies.forEach((e) => pushOne(e, false));
  if (state.targetsEnabled) state.targets.forEach((t) => pushOne(t, true));
  return list;
}

function drawRadar(now) {
  const rc = $("radar-canvas");
  if (!rc) return;
  const ctx = rc.getContext("2d");
  const W = rc.width, H = rc.height, cx = W / 2, cy = H / 2, R = W / 2 - 4;
  ctx.clearRect(0, 0, W, H);

  ctx.strokeStyle = "rgba(46,242,184,0.22)";
  ctx.lineWidth = 1;
  [0.33, 0.66, 1].forEach((k) => { ctx.beginPath(); ctx.arc(cx, cy, R * k, 0, Math.PI * 2); ctx.stroke(); });
  ctx.beginPath(); ctx.moveTo(cx, 4); ctx.lineTo(cx, H - 4); ctx.moveTo(4, cy); ctx.lineTo(W - 4, cy); ctx.stroke();

  ctx.fillStyle = "rgba(46,242,184,0.12)";
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, R, -Math.PI / 2 - toRad(FOV_H_DEG / 2), -Math.PI / 2 + toRad(FOV_H_DEG / 2));
  ctx.closePath();
  ctx.fill();

  const nAng = toRad(-state.heading - 90);
  ctx.fillStyle = "#2ef2b8";
  ctx.font = "bold 9px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("N", cx + Math.cos(nAng) * (R - 9), cy + Math.sin(nAng) * (R - 9) + 3);

  const plot = (lat, lng, color, size) => {
    const d = distMeters(state.lat, state.lng, lat, lng);
    if (d > RADAR_RANGE_M) return;
    const br = bearingDeg(state.lat, state.lng, lat, lng);
    const a = toRad(br - state.heading - 90);
    const r = (d / RADAR_RANGE_M) * R;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, size, 0, Math.PI * 2);
    ctx.fill();
  };

  state.medkits.forEach((m) => plot(m.lat, m.lng, "#34d399", 2.5));
  state.enemies.forEach((e) => plot(e.dispLat ?? e.lat, e.dispLng ?? e.lng, e.shieldOn ? "#38bdf8" : "#ff4d5e", 3.5));
  if (state.targetsEnabled) state.targets.forEach((t) => plot(t.lat, t.lng, "#f59e0b", 3));
  if (Math.floor(now / 150) % 2 === 0) {
    state.flyingGrenades.forEach((g) => plot(g.lat, g.lng, g.type === "flash" ? "#fef08a" : "#cbd5e1", 3.5));
  }

  ctx.fillStyle = "#fff";
  ctx.beginPath(); ctx.arc(cx, cy, 3, 0, Math.PI * 2); ctx.fill();
}

let lastFrameMs = performance.now();
function mainLoop(ts) {
  requestAnimationFrame(mainLoop);
  if (!state.inGame) return;

  const dt = Math.min((ts - lastFrameMs) / 1000, 0.1);
  lastFrameMs = ts;
  const now = Date.now();
  const w = WEAPONS[state.weaponIdx];

  if (state.reloadingUntil && now >= state.reloadingUntil) {
    state.reloadingUntil = 0;
    state.ammo[state.weaponIdx] = w.mag;
    updateWeaponStrip();
  }
  if (state.flashCount === 0 && state.flashRespawnAt && now >= state.flashRespawnAt) {
    state.flashCount = GRENADE_MAX;
    state.flashRespawnAt = 0;
    showToast("⚡ 閃光彈已補充");
  }
  if (state.smokeCount === 0 && state.smokeRespawnAt && now >= state.smokeRespawnAt) {
    state.smokeCount = GRENADE_MAX;
    state.smokeRespawnAt = 0;
    showToast("💨 煙霧彈已補充");
  }
  if (state.riotBrokenUntil && now >= state.riotBrokenUntil) {
    state.riotBrokenUntil = 0;
    state.riotHp = RIOT_MAX_HP;
    showToast("🛡️ 防爆盾已重置完成 (300/300)");
  }
  if (state.deadUntil && now >= state.deadUntil) {
    state.deadUntil = 0;
    state.hp = 100;
    syncSelf(true);
  }
  if (state.firing && w.auto) tryFireShot();

  state.spreadDeg = Math.max(w.baseSpread, state.spreadDeg - w.recover * dt);

  state.enemies.forEach((e) => {
    e.dispLat += (e.lat - e.dispLat) * Math.min(1, dt * 3.5);
    e.dispLng += (e.lng - e.dispLng) * Math.min(1, dt * 3.5);
  });

  for (let i = state.flyingGrenades.length - 1; i >= 0; i--) {
    if (now >= state.flyingGrenades[i].detonateAt) {
      const g = state.flyingGrenades.splice(i, 1)[0];
      detonateGrenade(g);
    }
  }
  state.smokes = state.smokes.filter((s) => s.endMs > now);
  state.tracers = state.tracers.filter((tr) => tr.endMs > now);

  state.flashAlpha = Math.max(0, state.flashAlpha - dt * 0.42);
  state.hurtAlpha = Math.max(0, state.hurtAlpha - dt * 1.8);
  const inSmoke = state.smokes.some((s) => distMeters(state.lat, state.lng, s.lat, s.lng) <= 12);
  state.smokeFogAlpha += ((inSmoke ? 1 : 0) - state.smokeFogAlpha) * Math.min(1, dt * 4);
  if ($("flash-overlay")) $("flash-overlay").style.opacity = state.flashAlpha.toFixed(2);
  if ($("hurt-overlay")) $("hurt-overlay").style.opacity = state.hurtAlpha.toFixed(2);
  if ($("smoke-fog-overlay")) $("smoke-fog-overlay").style.opacity = state.smokeFogAlpha.toFixed(2);
  if ($("riot-overlay")) $("riot-overlay").style.opacity = state.riotActive ? "1" : "0";

  const canvas = $("ar-canvas");
  if (!canvas) return;
  const cw = canvas.clientWidth || window.innerWidth;
  const ch = canvas.clientHeight || window.innerHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
    canvas.width = Math.round(cw * dpr);
    canvas.height = Math.round(ch * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cw, ch);

  const zoom = currentZoom();

  if (state.aiEnabled && state.aiBoxes.length) {
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    ctx.setLineDash([4, 4]);
    state.aiBoxes.forEach((b) => ctx.strokeRect(b.x * cw, b.y * ch, b.w * cw, b.h * ch));
    ctx.restore();
  }

  let nearMed = null;
  state.medkits.forEach((m) => {
    const p = projectGeo(m.lat, m.lng, 0, cw, ch, zoom);
    if (p.dist <= MEDKIT_PICKUP_M && (!nearMed || p.dist < nearMed.dist)) nearMed = p;
    if (!p.visible || p.dist > 120) return;
    const sz = clamp((10 / Math.max(p.dist, 1.5)) * 16, 7, 28);
    ctx.strokeStyle = "#34d399";
    ctx.lineWidth = 1.6;
    ctx.strokeRect(p.sx - sz / 2, p.sy - sz / 2, sz, sz);
    ctx.strokeRect(p.sx - sz / 2 + sz * 0.22, p.sy - sz / 2 - sz * 0.22, sz, sz);
    ctx.fillStyle = "#34d399";
    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`MED ${Math.round(p.dist)}m`, p.sx, p.sy + sz / 2 + 12);
  });
  const pickBtn = $("btn-pickup-med");
  if (pickBtn) {
    if (nearMed) {
      pickBtn.classList.remove("hidden");
      pickBtn.textContent = `＋ 拾取醫療包 (+40 HP · ${nearMed.dist.toFixed(1)}m)`;
    } else {
      pickBtn.classList.add("hidden");
    }
  }

  const targets = getProjectedTargets(cw, ch, zoom);
  targets.forEach((t) => {
    if (t.dead) return;
    const hasShield = t.raw.shieldOn || (t.raw.riotActive && (t.raw.riotHp || 0) > 0);
    const col = t.aiSnapped ? "#2ef2b8" : (hasShield ? "#38bdf8" : "#ff4d5e");
    const x = t.sx - t.w / 2, y = t.sy - t.h / 2;
    const cLen = Math.max(5, Math.min(12, t.w * 0.28));
    ctx.strokeStyle = col;
    ctx.lineWidth = t.aiSnapped ? 2 : 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y + cLen); ctx.lineTo(x, y); ctx.lineTo(x + cLen, y);
    ctx.moveTo(x + t.w - cLen, y); ctx.lineTo(x + t.w, y); ctx.lineTo(x + t.w, y + cLen);
    ctx.moveTo(x, y + t.h - cLen); ctx.lineTo(x, y + t.h); ctx.lineTo(x + cLen, y + t.h);
    ctx.moveTo(x + t.w - cLen, y + t.h); ctx.lineTo(x + t.w, y + t.h); ctx.lineTo(x + t.w, y + t.h - cLen);
    ctx.stroke();

    if (t.aiSnapped) {
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeRect(x - 2, y - 2, t.w + 4, t.h + 4);
      ctx.restore();
    }

    const bw = Math.max(28, t.w);
    ctx.fillStyle = "rgba(0,0,0,0.6)";
    ctx.fillRect(t.sx - bw / 2, y - 7, bw, 4);
    ctx.fillStyle = "#ff4d5e";
    ctx.fillRect(t.sx - bw / 2, y - 7, bw * clamp((t.raw.hp ?? 100) / 100, 0, 1), 4);
    if (t.raw.riotActive && (t.raw.riotHp || 0) > 0) {
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(t.sx - bw / 2, y - 11, bw * clamp(t.raw.riotHp / RIOT_MAX_HP, 0, 1), 3);
    }

    ctx.font = "bold 10px sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "#fff";
    const tag = `${t.aiSnapped ? "🤖 " : ""}${t.raw.codename || "敵人"} [${t.raw.floor || 1}F]`;
    ctx.fillText(tag, t.sx, y - 14);
    const accTag = !t.isTest && (t.raw.accuracy || 0) >= 18 ? ` (±${Math.round(t.raw.accuracy)}m)` : "";
    ctx.fillStyle = col;
    ctx.fillText(`${Math.round(t.dist)}m${accTag}`, t.sx, y + t.h + 12);
  });

  state.flyingGrenades.forEach((g) => {
    const prog = clamp((now - g.startMs) / Math.max(1, g.detonateAt - g.startMs), 0, 1);
    const curLat = g.fromLat + (g.lat - g.fromLat) * prog;
    const curLng = g.fromLng + (g.lng - g.fromLng) * prog;
    const arcAlt = Math.sin(prog * Math.PI) * 1.6;
    const pCur = projectGeo(curLat, curLng, arcAlt, cw, ch, zoom);
    const pEnd = projectGeo(g.lat, g.lng, 0, cw, ch, zoom);
    if (pEnd.visible) {
      ctx.save();
      ctx.strokeStyle = g.type === "flash" ? "#fde047" : "#cbd5e1";
      ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.arc(pEnd.sx, pEnd.sy, 16, 0, Math.PI * 2); ctx.stroke();
      ctx.restore();
      const rem = ((g.detonateAt - now) / 1000).toFixed(1);
      ctx.fillStyle = "#fff";
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`${g.type === "flash" ? "⚡" : "💨"} ${rem}s`, pEnd.sx, pEnd.sy - 20);
    }
    if (pCur.visible) {
      ctx.fillStyle = g.type === "flash" ? "#fef08a" : "#e2e8f0";
      ctx.beginPath(); ctx.arc(pCur.sx, pCur.sy, 5, 0, Math.PI * 2); ctx.fill();
    }
  });

  state.smokes.forEach((s) => {
    const p = projectGeo(s.lat, s.lng, 0, cw, ch, zoom);
    if (!p.visible || p.dist > 80) return;
    const rad = clamp((14 / Math.max(p.dist, 2)) * 90, 24, 150);
    ctx.fillStyle = "rgba(180, 192, 198, 0.88)";
    for (let i = -2; i <= 2; i++) {
      ctx.fillRect(p.sx + i * rad * 0.25 - rad * 0.25, p.sy - rad * 0.45 + (i % 2) * 10, rad * 0.5, rad * 0.85);
    }
  });

  state.tracers.forEach((tr) => {
    const alpha = clamp((tr.endMs - now) / 220, 0, 1);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = tr.color;
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(tr.x1, tr.y1); ctx.lineTo(tr.x2, tr.y2); ctx.stroke();
    ctx.fillStyle = tr.color;
    ctx.beginPath(); ctx.arc(tr.x2, tr.y2, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.font = "bold 11px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(tr.label, tr.x2, tr.y2 - 8);
    ctx.restore();
  });

  const effSpread = zoom > 1 ? state.spreadDeg * (w.id === "sniper" ? 0.08 : 0.38) : state.spreadDeg;
  const spreadPx = clamp(effSpread * (cw / (FOV_H_DEG / zoom)), 6, Math.min(cw, ch) * 0.32);
  ctx.save();
  ctx.strokeStyle = "rgba(46, 242, 184, 0.5)";
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.2;
  ctx.beginPath(); ctx.arc(cw / 2, ch / 2, spreadPx, 0, Math.PI * 2); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#2ef2b8";
  ctx.lineWidth = 2;
  const g = spreadPx * 0.55;
  ctx.beginPath();
  ctx.moveTo(cw / 2 - g - 8, ch / 2); ctx.lineTo(cw / 2 - g, ch / 2);
  ctx.moveTo(cw / 2 + g, ch / 2); ctx.lineTo(cw / 2 + g + 8, ch / 2);
  ctx.moveTo(cw / 2, ch / 2 - g - 8); ctx.lineTo(cw / 2, ch / 2 - g);
  ctx.moveTo(cw / 2, ch / 2 + g); ctx.lineTo(cw / 2, ch / 2 + g + 8);
  ctx.stroke();
  ctx.fillStyle = "rgba(46,242,184,0.85)";
  ctx.beginPath(); ctx.arc(cw / 2, ch / 2, 2, 0, Math.PI * 2); ctx.fill();
  ctx.font = "bold 10px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`±${effSpread.toFixed(1)}°`, cw / 2, ch / 2 + spreadPx + 14);
  ctx.restore();

  drawRadar(now);
  updateLiveTimers(now);
  stepAiDetect(now);
  syncSelf(false);
}

// ── 11. HUD 更新與彈窗 ──
function updateWeaponStrip() {
  const wrap = $("weapon-strip");
  if (!wrap) return;
  wrap.innerHTML = "";
  WEAPONS.forEach((w, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "wp-slot" + (i === state.weaponIdx ? " active" : "") + (state.riotActive && i !== 0 ? " locked" : "");
    const cur = state.ammo[i];
    btn.innerHTML = `
      <span class="wp-name">${w.name}</span>
      <span class="wp-ammo ${cur === 0 ? "empty" : ""}">${cur}/${w.mag}</span>
      <span class="wp-range">${w.range}m</span>
    `;
    btn.addEventListener("click", () => selectWeapon(i));
    wrap.appendChild(btn);
  });
}

function updateHudDom() {
  if ($("player-name")) $("player-name").textContent = state.codename;
  if ($("stat-kills")) $("stat-kills").textContent = state.kills;
  if ($("stat-deaths")) $("stat-deaths").textContent = state.deaths;
  if ($("stat-pts")) $("stat-pts").textContent = state.points;
  if ($("hp-num")) $("hp-num").textContent = state.hp;
  if ($("hp-fill")) $("hp-fill").style.width = `${clamp(state.hp, 0, 100)}%`;
  if ($("hud-floor")) $("hud-floor").textContent = `${state.floor}F`;

  const w = WEAPONS[state.weaponIdx];
  const zoom = currentZoom();
  if ($("btn-scope")) $("btn-scope").textContent = `🔍 ${zoom}x`;
  if ($("fire-sub")) $("fire-sub").textContent = w.auto ? "長按連發" : "單發點擊";
  $("scope-overlay")?.classList.toggle("hidden", zoom <= 1);
  if ($("scope-label")) $("scope-label").textContent = `${zoom}x`;
  $("shield-banner")?.classList.toggle("hidden", !state.shieldOn);

  $("btn-riot")?.classList.toggle("active", state.riotActive);
  $("btn-fire")?.classList.toggle("locked", state.shieldOn);
  $("btn-flash")?.classList.toggle("locked", state.shieldOn || state.flashCount <= 0);
  $("btn-smoke")?.classList.toggle("locked", state.shieldOn || state.smokeCount <= 0);
  $("btn-rocket")?.classList.toggle("locked", state.shieldOn || state.rockets <= 0);
  if ($("btn-rocket")) $("btn-rocket").textContent = `🚀 火箭 ${state.rockets}`;
  if ($("btn-use-revive")) $("btn-use-revive").textContent = `🎟️ 使用立即復活卷 (${state.revives})`;
}

function updateLiveTimers(now) {
  if ($("hud-gps")) $("hud-gps").textContent = state.hasGps ? `GPS ±${Math.round(state.accuracy)}m` : "GPS --";
  if ($("hud-heading")) $("hud-heading").textContent = `${String(Math.round(state.heading)).padStart(3, "0")}° ${cardinal(state.heading)} · ${Math.round(state.pitch)}°`;
  if ($("hud-online")) $("hud-online").textContent = `在線 ${state.enemies.size + 1}`;

  const flashBtn = $("btn-flash");
  if (flashBtn) {
    flashBtn.textContent = state.flashCount > 0 ? `⚡ 閃光 ${state.flashCount}` : `⚡ ${fmtMMSS(state.flashRespawnAt - now)}`;
  }
  const smokeBtn = $("btn-smoke");
  if (smokeBtn) {
    smokeBtn.textContent = state.smokeCount > 0 ? `💨 煙霧 ${state.smokeCount}` : `💨 ${fmtMMSS(state.smokeRespawnAt - now)}`;
  }
  const shBtn = $("btn-shield");
  if (shBtn) {
    if (state.shieldOn) {
      shBtn.textContent = "🛡️ 護盾 開";
      shBtn.classList.add("active");
      shBtn.classList.remove("locked");
    } else if (now < state.shieldLockUntil) {
      shBtn.textContent = `🔒 ${fmtMMSS(state.shieldLockUntil - now)}`;
      shBtn.classList.remove("active");
      shBtn.classList.add("locked");
    } else {
      shBtn.textContent = "🛡️ 護盾 關";
      shBtn.classList.remove("active", "locked");
    }
  }

  const rp = $("riot-pill");
  if (rp) {
    if (now < state.riotBrokenUntil) {
      rp.textContent = `⏳ ${fmtMMSS(state.riotBrokenUntil - now)}`;
      rp.classList.add("broken");
      $("btn-riot")?.classList.add("locked");
    } else {
      rp.textContent = `🛡️ ${state.riotHp}/${RIOT_MAX_HP}`;
      rp.classList.remove("broken");
      $("btn-riot")?.classList.remove("locked");
    }
  }

  const deathOv = $("death-overlay");
  if (deathOv) {
    const dead = now < state.deadUntil;
    deathOv.classList.toggle("hidden", !dead);
    if (dead && $("death-timer")) $("death-timer").textContent = fmtMMSS(state.deadUntil - now);
  }
}

function openModal(id) {
  $("modal-backdrop")?.classList.remove("hidden");
  document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
  $(id)?.classList.remove("hidden");
}
function closeModals() {
  $("modal-backdrop")?.classList.add("hidden");
  document.querySelectorAll(".modal").forEach((m) => m.classList.add("hidden"));
}

function renderArmory() {
  const el = $("armory-list");
  if (!el) return;
  el.innerHTML = WEAPONS.map((w) => {
    const rps = (1000 / w.fireMs).toFixed(1);
    const sz = clamp(w.maxSpread * 2.1, 12, 36);
    return `
      <div class="armory-row">
        <div>
          <b>${w.name}</b>（${w.range}m · ${w.auto ? "連發" : "單發"}）
          <div class="muted">射速 ${rps} 發/秒 · 換彈 ${(w.reloadMs / 1000).toFixed(1)}s · 傷害 ${w.minDmg}~${w.maxDmg}</div>
          <div class="muted">散佈 ±${w.baseSpread}° → 最大 ±${w.maxSpread}°</div>
        </div>
        <div class="spread-preview"><div class="spread-circle" style="width:${sz}px;height:${sz}px"></div></div>
      </div>`;
  }).join("");
}

async function renderLeaderboard() {
  const el = $("rank-list");
  if (!el) return;
  const now = Date.now();
  if (now - state.rankCache.ts > RANK_CACHE_MS && state.db) {
    el.innerHTML = "<div class='muted'>載入中…</div>";
    try {
      const { collection, query, orderBy, limit, getDocs } = state.fb;
      const snap = await getDocs(query(collection(state.db, "players"), orderBy("kills", "desc"), limit(15)));
      state.rankCache = { ts: now, rows: snap.docs.map((d) => d.data()) };
    } catch (_) {
      el.innerHTML = "<div class='muted'>讀取排行失敗</div>";
      return;
    }
  }
  el.innerHTML = state.rankCache.rows.map((r, i) => `
    <div class="rank-row">
      <span><b>#${i + 1}</b> ${r.codename || "玩家"}</span>
      <span class="mono-green">殺 ${r.kills || 0} / 死 ${r.deaths || 0} / ${r.points || 0}pt</span>
    </div>`).join("") || "<div class='muted'>尚無戰績資料</div>";
}

function openFaceCalib() {
  const cands = [...state.enemies.values()];
  if (state.targetsEnabled) state.targets.forEach((t) => cands.push(t));
  if (cands.length === 0) {
    showToast("場上沒有其他玩家可對準校準");
    return;
  }
  const applyTo = (t) => {
    const rawH = normDeg(state.heading - state.compassOffset);
    const trueBr = bearingDeg(state.lat, state.lng, t.lat, t.lng);
    state.compassOffset = Math.round(diffDeg(trueBr, rawH));
    localStorage.setItem("ar_compass_offset", String(state.compassOffset));
    if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
    closeModals();
    showToast(`🧭 已對準 ${t.codename} 完成校準 (${state.compassOffset}°)`);
  };
  if (cands.length === 1) { applyTo(cands[0]); return; }
  const list = $("calib-list");
  if (!list) return;
  list.innerHTML = "";
  cands.forEach((t) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn-secondary small-btn";
    b.textContent = `${t.codename || "敵人"} (${Math.round(distMeters(state.lat, state.lng, t.lat, t.lng))}m)`;
    b.addEventListener("click", () => applyTo(t));
    list.appendChild(b);
  });
  openModal("modal-calib");
}

// ── 12. 登入 / 登出（含防多重登入接管與踢出） ──
async function enterBattle(useGoogle) {
  if (!state.fbReady || !state.mockPassed) return;
  clearBootError();
  const inputName = ($("input-codename")?.value || "").trim();
  state.codename = inputName || `獵鷹-${Math.floor(10 + Math.random() * 89)}`;
  try {
    let cred;
    if (useGoogle) {
      const provider = new state.fb.GoogleAuthProvider();
      cred = await state.fb.signInWithPopup(state.auth, provider);
      state.isGoogle = true;
    } else {
      cred = await state.fb.signInAnonymously(state.auth);
      state.isGoogle = false;
    }
    state.uid = cred.user.uid;
    state.sessionId = generateSessionId();
    state.loginTs = Date.now();

    let tookOver = false;
    const { doc, getDoc } = state.fb;
    const snap = await getDoc(doc(state.db, "players", state.uid));
    if (snap.exists()) {
      const d = snap.data();
      if (d.online && state.loginTs - (d.lastSeenMs || 0) < ACTIVE_WINDOW_MS && d.sessionId) {
        tookOver = true;
      }
      state.kills = d.kills || 0;
      state.deaths = d.deaths || 0;
      state.points = d.points || 0;
      state.rockets = d.rockets || 0;
      state.revives = d.revives || 0;
      state.shieldLockUntil = d.shieldLockUntil || 0;
      state.riotBrokenUntil = d.riotBrokenUntil || 0;
      state.riotHp = d.riotBrokenUntil > state.loginTs ? 0 : (d.riotHp ?? RIOT_MAX_HP);
      state.deadUntil = d.deadUntil || 0;
      state.hp = state.deadUntil > state.loginTs ? 0 : (d.hp ?? 100);
    }

    // 通知同瀏覽器其他分頁立即登出（0 雲端讀取）
    try {
      localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({
        uid: state.uid,
        sessionId: state.sessionId,
        ts: state.loginTs,
      }));
    } catch (_) {}

    $("login-screen")?.classList.remove("active");
    $("game-screen")?.classList.add("active");
    state.inGame = true;

    spawnMedkits();
    updateWeaponStrip();
    updateHudDom();

    // 先寫入新 sessionId 覆蓋雲端，再啟動監聽，避免被舊值誤踢
    await syncSelf(true);
    attachListeners();
    if (tookOver) showToast("⚠️ 已接管其他裝置的在線連線", 2600);
    await startSensorsAndCamera();
  } catch (err) {
    reportBootError(`登入失敗：${err.message}`);
  }
}

async function logoutGame(kicked = false, reason = "") {
  flushBurstQueue();
  detachListeners();
  // 被踢出時不要寫 online: false，以免把剛登入的新裝置蓋成離線
  if (!kicked && state.db && state.uid) {
    try {
      const { doc, setDoc } = state.fb;
      await setDoc(doc(state.db, "players", state.uid), { online: false }, { merge: true });
    } catch (_) {}
  }
  const video = $("cam-video");
  if (video?.srcObject) {
    video.srcObject.getTracks().forEach((tr) => tr.stop());
    video.srcObject = null;
  }
  state.inGame = false;
  state.firing = false;
  state.riotActive = false;
  state.enemies.clear();
  closeModals();
  $("game-screen")?.classList.remove("active");
  $("login-screen")?.classList.add("active");
  if (kicked && reason) reportBootError(reason);
}

// ── 13. 事件綁定與啟動 ──
function bindUiEvents() {
  on("btn-recheck-gps", "click", runAntiMockGpsCheck);
  on("btn-guest-login", "click", () => enterBattle(false));
  on("btn-google-login", "click", () => enterBattle(true));

  on("btn-floor-down", "click", () => { state.floor = Math.max(-5, state.floor - 1); updateHudDom(); syncSelf(true); });
  on("btn-floor-up", "click", () => { state.floor = Math.min(99, state.floor + 1); updateHudDom(); syncSelf(true); });
  on("btn-calib", "click", openFaceCalib);
  on("btn-calib-modal", "click", openFaceCalib);
  on("btn-pickup-med", "click", pickupNearestMedkit);

  on("btn-flash", "click", () => throwGrenade("flash"));
  on("btn-smoke", "click", () => throwGrenade("smoke"));
  on("btn-shield", "click", toggleProtectionShield);
  on("btn-rocket", "click", fireRocket);
  on("btn-reload", "click", startReload);
  on("btn-scope", "click", cycleScope);

  on("btn-riot", "pointerdown", (e) => { e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); holdRiotShield(e.pointerId); });
  const endRiot = (e) => { if (state.riotPointerId === e.pointerId) releaseRiotShield(); };
  on("btn-riot", "pointerup", endRiot);
  on("btn-riot", "pointercancel", endRiot);

  on("btn-fire", "pointerdown", (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    state.firePointerId = e.pointerId;
    state.firing = true;
    $("btn-fire")?.classList.add("firing");
    tryFireShot();
  });
  const endFire = (e) => {
    if (state.firePointerId === e.pointerId) {
      state.firing = false;
      state.firePointerId = null;
      $("btn-fire")?.classList.remove("firing");
      flushBurstQueue();
    }
  };
  on("btn-fire", "pointerup", endFire);
  on("btn-fire", "pointercancel", endFire);

  on("btn-armory", "click", () => { renderArmory(); openModal("modal-armory"); });
  on("btn-shop", "click", () => {
    if ($("shop-pts")) $("shop-pts").textContent = state.points;
    if ($("shop-rockets")) $("shop-rockets").textContent = state.rockets;
    if ($("shop-revives")) $("shop-revives").textContent = state.revives;
    openModal("modal-shop");
  });
  on("btn-rank", "click", () => { openModal("modal-rank"); renderLeaderboard(); });
  on("btn-settings", "click", () => {
    if ($("stat-skipped")) $("stat-skipped").textContent = state.stats.skipped;
    if ($("stat-batched")) $("stat-batched").textContent = state.stats.batched;
    if ($("stat-gps-drop")) $("stat-gps-drop").textContent = state.stats.gpsDrop;
    if ($("set-sensor-src")) $("set-sensor-src").textContent = state.sensorSrc;
    if ($("set-account-info")) $("set-account-info").textContent = `${state.codename} (${state.isGoogle ? "Google" : "遊客"})`;
    if ($("rng-compass")) $("rng-compass").value = String(state.compassOffset);
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
    openModal("modal-settings");
  });

  on("modal-backdrop", "click", (e) => {
    if (e.target.id === "modal-backdrop" || e.target.dataset?.close === "1") closeModals();
  });

  on("btn-buy-rocket", "click", () => {
    if (state.points < ROCKET_COST) { showToast("積分不足"); return; }
    state.points -= ROCKET_COST;
    state.rockets += 1;
    if ($("shop-pts")) $("shop-pts").textContent = state.points;
    if ($("shop-rockets")) $("shop-rockets").textContent = state.rockets;
    updateHudDom(); syncSelf(true);
  });
  on("btn-buy-revive", "click", () => {
    if (state.points < REVIVE_COST) { showToast("積分不足"); return; }
    state.points -= REVIVE_COST;
    state.revives += 1;
    if ($("shop-pts")) $("shop-pts").textContent = state.points;
    if ($("shop-revives")) $("shop-revives").textContent = state.revives;
    updateHudDom(); syncSelf(true);
  });
  on("btn-use-revive", "click", () => {
    if (state.revives <= 0) { showToast("沒有復活卷"); return; }
    state.revives -= 1;
    state.deadUntil = 0;
    state.hp = 100;
    updateHudDom(); syncSelf(true);
    showToast("🎟️ 已立即復活！");
  });

  on("chk-targets", "change", (e) => {
    state.targetsEnabled = e.target.checked;
    if (state.targetsEnabled) spawnTestTargets();
  });
  on("chk-ai", "change", (e) => toggleAiMagnet(e.target.checked));
  on("rng-compass", "input", (e) => {
    state.compassOffset = Number(e.target.value);
    localStorage.setItem("ar_compass_offset", String(state.compassOffset));
    if ($("compass-val")) $("compass-val").textContent = `${state.compassOffset}°`;
  });
  on("btn-logout", "click", () => logoutGame(false));

  // 同瀏覽器多分頁即時互踢
  window.addEventListener("storage", (e) => {
    if (e.key !== SESSION_STORAGE_KEY || !e.newValue || !state.inGame) return;
    try {
      const data = JSON.parse(e.newValue);
      if (data.uid === state.uid && data.sessionId !== state.sessionId) {
        logoutGame(true, "此帳號已在另一個瀏覽器分頁登入，本分頁已強制登出。");
      }
    } catch (_) {}
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) flushBurstQueue();
  });
}

// ── 啟動入口（先跑反假造定位，與 Firebase 互不阻塞） ──
try {
  bindUiEvents();
  runAntiMockGpsCheck();
  initFirebase();
  requestAnimationFrame(mainLoop);
} catch (err) {
  reportBootError(`啟動失敗：${err.message}`);
}
