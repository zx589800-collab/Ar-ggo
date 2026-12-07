// ==========================================================
// GLOBAL AR HUNT v8.4 3D - 獨立組隊模組 (party.js)
// 方案 A（免改 Firestore 安全規則 · 0 額外常駐監聽流量）
// ==========================================================

export const PARTY_MAX_MEMBERS = 6;
export const PARTY_KILL_COIN_POOL = 30;
export const PARTY_COIN_MSG_TAG = "__PARTY_COIN__";

// 全場統一顏色規範
export const PARTY_COLORS = {
  teammate: "#38bdf8",      // 隊友：藍色
  enemy: "#ff4d5e",         // 實體敵人：紅色
  shield: "#22c55e",        // 防爆盾 / 保護裝置：綠色
  shieldGlow: "rgba(34, 197, 94, 0.28)",
  dungeon: "#111827",       // 未來副本敵人：黑色
  dungeonStroke: "#cbd5e1", // 副本敵人淺灰描邊（暗背景防隱形）
  flash: "#fde047",         // 閃光彈：統一黃色
  testTarget: "#f59e0b",    // 單人測試標靶：橘黃色
};

const CODE_REGEX = /^[A-Z0-9]{2,8}$/;
const PASS_MIN_LEN = 2;
const PASS_MAX_LEN = 16;

// 簡易備援雜湊（僅在無 crypto.subtle 的非 HTTPS 環境啟用）
function fallbackHash(str) {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

// 使用 SHA-256 雜湊隊伍密碼，避免明文寫入雲端
export async function hashPartyPassword(code, rawPass) {
  const payload = `${code}:${rawPass}:ar_ggo_party_v1`;
  try {
    if (window.crypto?.subtle) {
      const buf = new TextEncoder().encode(payload);
      const digest = await window.crypto.subtle.digest("SHA-256", buf);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("")
        .slice(0, 32);
    }
  } catch (_) {}
  return fallbackHash(payload);
}

// 檢查並正規化登入頁輸入的隊號與密碼
export function parsePartyInput(rawCode = "", rawPass = "") {
  const code = String(rawCode || "").trim().toUpperCase();
  const pass = String(rawPass || "").trim();

  if (!code && !pass) {
    return { mode: "solo", code: "", pass: "", error: null };
  }
  if (!code || !pass) {
    return {
      mode: "invalid",
      code,
      pass,
      error: "請同時輸入「隊號」與「密碼」（或兩欄皆留空以單人進場）。",
    };
  }
  if (!CODE_REGEX.test(code)) {
    return {
      mode: "invalid",
      code,
      pass,
      error: "隊號格式限 2～8 碼英文字母或數字（例如：A01、TEAM6）。",
    };
  }
  if (pass.length < PASS_MIN_LEN || pass.length > PASS_MAX_LEN) {
    return {
      mode: "invalid",
      code,
      pass,
      error: `隊伍密碼長度需為 ${PASS_MIN_LEN}～${PASS_MAX_LEN} 字元。`,
    };
  }
  return { mode: "party", code, pass, error: null };
}

// 登入時驗證隊伍（單欄位查詢，免建 Firestore 複合索引）
export async function verifyAndJoinParty({
  db,
  fb,
  uid,
  rawCode,
  rawPass,
  activeWindowMs = 90000,
  nowMs = Date.now(),
}) {
  const parsed = parsePartyInput(rawCode, rawPass);
  if (parsed.error) {
    return { ok: false, error: parsed.error };
  }
  if (parsed.mode === "solo") {
    return {
      ok: true,
      mode: "solo",
      partyCode: "",
      partyPassHash: "",
      created: false,
      memberCount: 1,
    };
  }

  const passHash = await hashPartyPassword(parsed.code, parsed.pass);
  const q = fb.query(
    fb.collection(db, "players"),
    fb.where("partyCode", "==", parsed.code)
  );
  const snap = await fb.getDocs(q);

  const activeOthers = [];
  snap.forEach((docSnap) => {
    if (docSnap.id === uid) return;
    const d = docSnap.data();
    if (!d || d.online === false) return;
    const lastSeen = Number(d.lastSeenMs || 0);
    if (nowMs - lastSeen <= activeWindowMs) {
      activeOthers.push(d);
    }
  });

  // 目前無人在線 → 自動建立該隊號
  if (activeOthers.length === 0) {
    return {
      ok: true,
      mode: "party",
      partyCode: parsed.code,
      partyPassHash: passHash,
      created: true,
      memberCount: 1,
    };
  }

  // 檢查 6 人上限
  if (activeOthers.length >= PARTY_MAX_MEMBERS) {
    return {
      ok: false,
      error: `⛔ 隊伍 [${parsed.code}] 已滿員（上限 ${PARTY_MAX_MEMBERS} 人）。`,
    };
  }

  // 比對在線隊員的密碼雜湊（取最早上線者為準）
  activeOthers.sort((a, b) => Number(a.partyJoinedAt || 0) - Number(b.partyJoinedAt || 0));
  const expectedHash = activeOthers[0].partyPassHash || "";
  if (expectedHash && expectedHash !== passHash) {
    return {
      ok: false,
      error: `⛔ 隊伍 [${parsed.code}] 密碼錯誤，請確認後再試。`,
    };
  }

  return {
    ok: true,
    mode: "party",
    partyCode: parsed.code,
    partyPassHash: passHash,
    created: false,
    memberCount: activeOthers.length + 1,
  };
}

// 判斷另一位玩家是否為同隊隊友（同時核對隊號與密碼雜湊）
export function isSameParty(state, other) {
  if (!state?.partyCode || !other?.partyCode) return false;
  if (state.partyCode !== other.partyCode) return false;
  if (state.partyPassHash && other.partyPassHash && state.partyPassHash !== other.partyPassHash) {
    return false;
  }
  return true;
}

// 取得目前在線的隊友清單（不含自己）
export function getOnlineTeammates(state, nowMs = Date.now(), activeWindowMs = 90000) {
  if (!state?.partyCode || !state?.enemies) return [];
  const list = [];
  state.enemies.forEach((p) => {
    if (!p || p.online === false) return;
    if (nowMs - Number(p.lastSeenMs || 0) > activeWindowMs) return;
    if (isSameParty(state, p)) list.push(p);
  });
  return list;
}

// 取得當前組隊在線總人數（含自己；單人回傳 1）
export function getPartySize(state, nowMs = Date.now(), activeWindowMs = 90000) {
  if (!state?.partyCode) return 1;
  return 1 + getOnlineTeammates(state, nowMs, activeWindowMs).length;
}

// 計算擊殺遊戲幣分配（總額 ÷ 當前組隊人數，採四捨五入）
export function calcPartyCoinShare(partySize = 1, totalCoins = PARTY_KILL_COIN_POOL) {
  const n = Math.max(1, Math.min(PARTY_MAX_MEMBERS, Number(partySize || 1)));
  return Math.max(1, Math.round(totalCoins / n));
}

// 擊殺實體玩家時，計算自己應得金額並透過現有 inbox 分發給同隊隊友
export async function distributePartyKillCoins({
  state,
  db,
  fb,
  victimName = "敵人",
  totalCoins = PARTY_KILL_COIN_POOL,
  nowMs = Date.now(),
  activeWindowMs = 90000,
}) {
  const teammates = getOnlineTeammates(state, nowMs, activeWindowMs);
  const partySize = state.partyCode ? 1 + teammates.length : 1;
  const share = calcPartyCoinShare(partySize, totalCoins);

  if (db && fb && teammates.length > 0) {
    const tasks = teammates.map((tm) =>
      fb.addDoc(fb.collection(db, "players", tm.uid, "inbox"), {
        from: state.uid,
        fromName: state.codename,
        dmg: share, // 相容現有 Firestore 安全規則 (0 <= dmg <= 350)
        weaponName: PARTY_COIN_MSG_TAG,
        victimName,
        partyCode: state.partyCode,
        partySize,
        ts: nowMs,
      }).catch(() => {})
    );
    await Promise.allSettled(tasks);
  }

  return { share, partySize, teammateCount: teammates.length };
}

// 取得實體配色（區分隊友藍 / 敵人紅 / 護盾綠 / 副本黑 / 標靶橘）
export function getEntityPalette(entity, state, { isTest = false, isDungeon = false } = {}) {
  if (isDungeon) {
    return {
      kind: "dungeon",
      color: PARTY_COLORS.dungeon,
      stroke: PARTY_COLORS.dungeonStroke,
      shielded: false,
      shieldColor: PARTY_COLORS.shield,
    };
  }
  if (isTest) {
    const shielded = Boolean(entity?.shieldOn || (entity?.riotActive && (entity?.riotHp || 0) > 0));
    return {
      kind: "test",
      color: shielded ? PARTY_COLORS.shield : PARTY_COLORS.testTarget,
      stroke: "#fffbeb",
      shielded,
      shieldColor: PARTY_COLORS.shield,
    };
  }
  const teammate = isSameParty(state, entity);
  const shielded = Boolean(entity?.shieldOn || (entity?.riotActive && (entity?.riotHp || 0) > 0));
  return {
    kind: teammate ? "teammate" : "enemy",
    teammate,
    color: teammate ? PARTY_COLORS.teammate : PARTY_COLORS.enemy,
    stroke: shielded ? PARTY_COLORS.shield : "#ffffff",
    shielded,
    shieldColor: PARTY_COLORS.shield,
  };
}
