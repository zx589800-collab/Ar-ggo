// ==========================================================
// GLOBAL AR HUNT v8.6.1 3D - 組隊、隊長交接與左側名冊模組 (party.js)
// ==========================================================

export const PARTY_MAX_MEMBERS = 6;
export const PARTY_COLORS = {
  ally: "#38bdf8",    // 隊友（天藍）
  enemy: "#ff4d5e",   // 敵人（紅）
  shield: "#22c55e",  // 護盾（綠）
  flash: "#facc15",   // 閃光彈（黃）
  dungeon: "#0a0a0a", // 副本怪物（黑）
};

const $ = (id) => document.getElementById(id);

let deps = null;
let lastRosterSig = "";
let lastModalSig = "";

const nowMs = () => (typeof deps?.now === "function" ? deps.now() : Date.now());

function escHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;",
  }[c]));
}

// 讀取登入大廳的隊號與密碼輸入
export function readPartyInputs() {
  const codeRaw = ($("input-party-code")?.value || "").trim().toUpperCase();
  const passRaw = ($("input-party-pass")?.value || "").trim();

  if (!codeRaw && !passRaw) {
    return { ok: true, partyCode: "", partyPass: "" };
  }
  if (!codeRaw || !passRaw) {
    return { ok: false, error: "組隊須同時填寫「隊號」與「隊伍密碼」，或兩欄皆留空以單人出擊。" };
  }
  if (codeRaw.length < 2 || codeRaw.length > 12) {
    return { ok: false, error: "隊號長度須為 2～12 字元。" };
  }
  if (passRaw.length < 2 || passRaw.length > 16) {
    return { ok: false, error: "隊伍密碼長度須為 2～16 字元。" };
  }
  return { ok: true, partyCode: codeRaw, partyPass: passRaw };
}

// 將隊號＋密碼雜湊為 partyKey（避免明文比對）
export async function buildPartyKey(partyCode, partyPass) {
  const raw = `ar_party_v1::${String(partyCode || "").trim().toUpperCase()}::${String(partyPass || "").trim()}`;
  try {
    if (window.crypto?.subtle) {
      const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw));
      return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    }
  } catch (_) {}
  // 非 HTTPS 環境備援雜湊
  let h1 = 2166136261, h2 = 33554467;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619);
    h2 = Math.imul(h2 ^ ch, 2246822519);
  }
  return `fb_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

// 登入前檢查隊伍密碼與 6 人上限
export async function validatePartyJoin(db, fb, selfUid, partyCode, partyKey, activeWindowMs, now = Date.now()) {
  if (!partyCode || !partyKey) return { ok: true, currentCount: 1 };
  if (!db || !fb) return { ok: false, error: "伺服器尚未連線，無法驗證隊伍。" };

  try {
    const { collection, query, where, getDocs } = fb;
    const snap = await getDocs(query(collection(db, "players"), where("partyCode", "==", partyCode)));
    let sameKeyCount = 0;
    let wrongPass = false;

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || d.uid === selfUid || !d.online) return;
      if (now - (d.lastSeenMs || 0) > activeWindowMs) return;
      if (d.partyKey && d.partyKey !== partyKey) {
        wrongPass = true;
      } else if (d.partyKey === partyKey) {
        sameKeyCount += 1;
      }
    });

    if (wrongPass) {
      return { ok: false, error: `隊號「${partyCode}」已存在且密碼不符，請確認密碼或更換隊號。` };
    }
    if (sameKeyCount >= PARTY_MAX_MEMBERS) {
      return { ok: false, error: `小隊「${partyCode}」人數已滿 (${PARTY_MAX_MEMBERS}/${PARTY_MAX_MEMBERS})。` };
    }
    return { ok: true, currentCount: sameKeyCount + 1 };
  } catch (_) {
    return { ok: true, currentCount: 1 };
  }
}

export function isAllyPlayer(player, state) {
  if (!player || !state?.partyKey) return false;
  return Boolean(player.partyKey && player.partyKey === state.partyKey);
}

export function isAllyUid(uid, state) {
  if (!uid || !state?.partyKey || !state?.enemies) return false;
  return isAllyPlayer(state.enemies.get(uid), state);
}

export function getOnlineAllies(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.enemies) return [];
  const list = [];
  state.enemies.forEach((p) => {
    if (!p || !p.online) return;
    if (now - (p.lastSeenMs || 0) > activeWindowMs) return;
    if (isAllyPlayer(p, state)) list.push(p);
  });
  return list;
}

export function calcKillCoinSplit(totalCoins, teamCount) {
  return Math.round(Number(totalCoins || 0) / Math.max(1, Number(teamCount || 1)));
}

// 取得小隊所有在線成員（含自己），並依交接時間／入隊順序判定唯一隊長
export function resolvePartyLeader(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.uid) {
    return { leaderUid: "", leaderUpdatedAt: 0 };
  }
  const allies = getOnlineAllies(state, activeWindowMs, now);
  const members = [
    {
      uid: state.uid,
      partyJoinedAt: Number(state.partyJoinedAt || state.loginTs || 0),
      partyLeaderUid: state.partyLeaderUid || "",
      partyLeaderUpdatedAt: Number(state.partyLeaderUpdatedAt || 0),
    },
    ...allies.map((a) => ({
      uid: a.uid,
      partyJoinedAt: Number(a.partyJoinedAt || a.lastSeenMs || 0),
      partyLeaderUid: a.partyLeaderUid || "",
      partyLeaderUpdatedAt: Number(a.partyLeaderUpdatedAt || 0),
    })),
  ];

  const memberSet = new Set(members.map((m) => m.uid));

  // 1) 優先採用「最新一次交接紀錄」且該隊長仍在線
  let chosenUid = "";
  let bestTs = 0;
  for (const m of members) {
    if (m.partyLeaderUid && memberSet.has(m.partyLeaderUid)) {
      const ts = m.partyLeaderUpdatedAt || 0;
      if (ts > bestTs || (ts === bestTs && chosenUid && m.partyLeaderUid < chosenUid)) {
        bestTs = ts;
        chosenUid = m.partyLeaderUid;
      }
    }
  }
  if (chosenUid) {
    return { leaderUid: chosenUid, leaderUpdatedAt: bestTs };
  }

  // 2) 無交接紀錄或原隊長已離線／退隊：自動由最早入隊者在位（同時間比 uid）
  members.sort((a, b) => {
    const ja = a.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    const jb = b.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    if (ja !== jb) return ja - jb;
    return String(a.uid).localeCompare(String(b.uid));
  });
  return { leaderUid: members[0]?.uid || state.uid, leaderUpdatedAt: 0 };
}

// 取得排序後的小隊名單：隊長永遠第 1 位，其餘依入隊順序往下排
export function getOrderedPartyMembers(state, activeWindowMs, now = nowMs()) {
  if (!state?.partyKey || !state?.uid) return [];
  const { leaderUid } = resolvePartyLeader(state, activeWindowMs, now);
  const allies = getOnlineAllies(state, activeWindowMs, now);

  const selfEntry = {
    uid: state.uid,
    codename: state.codename || "自己",
    floor: state.floor || 1,
    hp: Math.max(0, Math.min(100, Math.round(state.hp ?? 100))),
    dead: now < (state.deadUntil || 0) || Boolean(state.inDungeon && state.dungeon?.spectating),
    distM: 0,
    isSelf: true,
    isLeader: leaderUid === state.uid,
    partyJoinedAt: Number(state.partyJoinedAt || state.loginTs || 0),
  };

  const allyEntries = allies.map((a) => {
    const lat = a.dispLat ?? a.lat;
    const lng = a.dispLng ?? a.lng;
    const d = deps?.distMeters ? Math.round(deps.distMeters(state.lat, state.lng, lat, lng)) : 0;
    return {
      uid: a.uid,
      codename: a.codename || "隊員",
      floor: a.floor || 1,
      hp: Math.max(0, Math.min(100, Math.round(a.hp ?? 100))),
      dead: now < (a.deadUntil || 0) || (a.hp ?? 100) <= 0,
      distM: d,
      isSelf: false,
      isLeader: leaderUid === a.uid,
      partyJoinedAt: Number(a.partyJoinedAt || a.lastSeenMs || 0),
    };
  });

  const all = [selfEntry, ...allyEntries];
  all.sort((a, b) => {
    if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
    const ja = a.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    const jb = b.partyJoinedAt || Number.MAX_SAFE_INTEGER;
    if (ja !== jb) return ja - jb;
    return String(a.uid).localeCompare(String(b.uid));
  });
  return all;
}

export function initPartyUi(options) {
  deps = options || null;
  lastRosterSig = "";
  lastModalSig = "";

  $("btn-party")?.addEventListener("click", () => {
    const st = deps?.getState?.();
    if (!st) return;
    lastModalSig = "";
    renderPartyModal(st, deps.activeWindowMs || 90000, nowMs());
    deps.openModal?.("modal-party");
  });

  $("btn-copy-party")?.addEventListener("click", async () => {
    const st = deps?.getState?.();
    if (!st?.partyCode) return;
    const text = `加入我的 GLOBAL AR HUNT 小隊！隊號：${st.partyCode}｜密碼：${st.partyPass}`;
    try {
      await navigator.clipboard.writeText(text);
      deps?.showToast?.("📋 已複製小隊邀請資訊", 1600);
    } catch (_) {
      deps?.showToast?.(`隊號 ${st.partyCode} · 密碼 ${st.partyPass}`, 2400);
    }
  });

  $("btn-leave-party")?.addEventListener("click", () => {
    deps?.onLeaveParty?.();
  });

  // 事件委派處理「交接隊長」點擊，避免重繪時漏點
  $("party-member-list")?.addEventListener("click", (e) => {
    const btn = e.target?.closest?.(".js-transfer-leader");
    if (!btn) return;
    const targetUid = btn.dataset.uid || "";
    const targetName = btn.dataset.name || "隊員";
    if (targetUid) deps?.onTransferLeader?.(targetUid, targetName);
  });
}

// 左側雷達下方小隊即時名冊（隊長永遠置頂）
function renderLeftHudRoster(state, members) {
  const rosterEl = $("hud-party-roster");
  const bareEl = document.querySelector(".player-bare");
  const inParty = Boolean(state?.partyKey && members.length > 0);

  bareEl?.classList.toggle("in-party-compact", inParty);
  if (!rosterEl) return;

  if (!inParty) {
    rosterEl.classList.add("hidden");
    if (lastRosterSig !== "") {
      rosterEl.innerHTML = "";
      lastRosterSig = "";
    }
    return;
  }

  rosterEl.classList.remove("hidden");
  const sig = members
    .map((m) => `${m.uid}:${m.codename}:${m.floor}:${m.hp}:${m.dead ? 1 : 0}:${m.isLeader ? 1 : 0}:${m.isSelf ? 1 : 0}`)
    .join("|");
  if (sig === lastRosterSig) return;
  lastRosterSig = sig;

  rosterEl.innerHTML = members.map((m) => {
    const cls = [
      "hpr-row",
      m.isLeader ? "is-leader" : "",
      m.isSelf ? "is-self" : "",
      m.dead ? "is-dead" : "",
    ].filter(Boolean).join(" ");
    const icon = m.isLeader ? "👑" : (m.isSelf ? "★" : "●");
    const nameHtml = escHtml(m.codename);
    const hpText = m.dead ? "倒地" : String(m.hp);
    const pct = m.dead ? 0 : m.hp;
    return `
      <div class="${cls}">
        <div class="hpr-top">
          <span class="hpr-name">${icon} ${nameHtml}</span>
          <span class="hpr-hp">${hpText}</span>
        </div>
        <div class="hpr-track"><div class="hpr-fill" style="width:${pct}%"></div></div>
      </div>`;
  }).join("");
}

export function renderPartyModal(state, activeWindowMs, now = nowMs()) {
  const codeEl = $("party-modal-code");
  const countEl = $("party-modal-count");
  const copyBtn = $("btn-copy-party");
  const leaveBtn = $("btn-leave-party");
  const listEl = $("party-member-list");
  if (!listEl) return;

  if (!state?.partyKey) {
    if (codeEl) codeEl.textContent = "單人作戰";
    if (countEl) countEl.textContent = `1 / ${PARTY_MAX_MEMBERS} 人`;
    copyBtn?.classList.add("hidden");
    leaveBtn?.classList.add("hidden");
    const soloSig = `solo:${state?.codename}:${state?.floor}:${Math.round(state?.hp ?? 100)}`;
    if (soloSig !== lastModalSig) {
      lastModalSig = soloSig;
      const hp = Math.max(0, Math.min(100, Math.round(state?.hp ?? 100)));
      listEl.innerHTML = `
        <div class="party-member-row is-self">
          <div class="pm-top">
            <span class="pm-name">★ ${escHtml(state?.codename || "自己")} [${state?.floor || 1}F]</span>
            <span class="pm-meta">自己 · HP ${hp}</span>
          </div>
          <div class="pm-hp-track"><div class="pm-hp-fill" style="width:${hp}%"></div></div>
        </div>`;
    }
    return;
  }

  const members = getOrderedPartyMembers(state, activeWindowMs, now);
  const selfIsLeader = Boolean(members[0]?.isSelf && members[0]?.isLeader);

  if (codeEl) codeEl.textContent = state.partyCode;
  if (countEl) countEl.textContent = `${members.length} / ${PARTY_MAX_MEMBERS} 人`;
  copyBtn?.classList.remove("hidden");
  leaveBtn?.classList.remove("hidden");
  if (leaveBtn) {
    leaveBtn.disabled = Boolean(state.inDungeon);
    leaveBtn.textContent = state.inDungeon
      ? "🔒 副本進行中無法退出組隊"
      : "🚪 退出組隊（強制保護 30 秒）";
  }

  const sig = `${selfIsLeader ? 1 : 0}::` + members
    .map((m) => `${m.uid}:${m.codename}:${m.floor}:${m.hp}:${m.dead ? 1 : 0}:${m.distM}:${m.isLeader ? 1 : 0}`)
    .join("|");
  if (sig === lastModalSig) return;
  lastModalSig = sig;

  listEl.innerHTML = members.map((m) => {
    const cls = [
      "party-member-row",
      m.isSelf ? "is-self" : "",
      m.isLeader ? "is-leader" : "",
      m.dead ? "is-dead" : "",
    ].filter(Boolean).join(" ");
    const icon = m.isLeader ? "👑" : (m.isSelf ? "★" : "🔵");
    const leaderChip = m.isLeader ? `<span class="pm-leader-badge">隊長</span>` : "";
    const distLabel = m.isSelf ? "自己" : `${m.distM}m`;
    const hpLabel = m.dead ? "💀 倒地" : `HP ${m.hp}`;
    const transferBtn = selfIsLeader && !m.isSelf
      ? `<button type="button" class="btn-mini gold pm-transfer-btn js-transfer-leader" data-uid="${escHtml(m.uid)}" data-name="${escHtml(m.codename)}">👑 交接隊長</button>`
      : "";

    return `
      <div class="${cls}">
        <div class="pm-top">
          <span class="pm-name">${icon} ${escHtml(m.codename)} [${m.floor}F] ${leaderChip}</span>
          <div class="pm-right">
            <span class="pm-meta">${distLabel} · ${hpLabel}</span>
            ${transferBtn}
          </div>
        </div>
        <div class="pm-hp-track"><div class="pm-hp-fill" style="width:${m.dead ? 0 : m.hp}%"></div></div>
      </div>`;
  }).join("");
}

export function updatePartyHud(state, activeWindowMs, now = nowMs()) {
  const tagEl = $("hud-party-tag");
  const badgeEl = $("party-badge");
  const btnEl = $("btn-party");

  if (!state?.partyKey) {
    tagEl?.classList.add("hidden");
    badgeEl?.classList.add("hidden");
    btnEl?.classList.remove("in-party");
    renderLeftHudRoster(state, []);
    const modal = $("modal-party");
    if (modal && !modal.classList.contains("hidden")) {
      renderPartyModal(state, activeWindowMs, now);
    }
    return;
  }

  const members = getOrderedPartyMembers(state, activeWindowMs, now);
  const total = members.length;

  if (tagEl) {
    tagEl.classList.remove("hidden");
    tagEl.textContent = `👥${state.partyCode} ${total}/${PARTY_MAX_MEMBERS}`;
  }
  if (badgeEl) {
    badgeEl.classList.remove("hidden");
    badgeEl.textContent = String(total);
  }
  btnEl?.classList.add("in-party");

  renderLeftHudRoster(state, members);

  const modal = $("modal-party");
  if (modal && !modal.classList.contains("hidden")) {
    renderPartyModal(state, activeWindowMs, now);
  }
}
