// ==========================================================
// GLOBAL AR HUNT v8.4 3D - 獨立組隊模組 (party.js)
// 方案 A：免改 Firebase 規則 · 全球同圖 · 上限 6 人 · 密碼雜湊
// ==========================================================

export const PARTY_MAX_SIZE = 6;

export const PARTY_COLORS = {
  ally: "#38bdf8",
  enemy: "#ff4d5e",
  shield: "#22c55e",
  dungeon: "#0a0a0a",
  flash: "#fde047",
};

const $ = (id) => document.getElementById(id);
let deps = null;

export function readPartyInputs() {
  const rawCode = ($("input-party-code")?.value || "").trim().toUpperCase();
  const rawPass = ($("input-party-pass")?.value || "").trim();

  if (!rawCode && !rawPass) {
    return { ok: true, partyCode: "", partyPass: "" };
  }
  if (!rawCode || !rawPass) {
    return {
      ok: false,
      error: "組隊須同時填寫「隊號」與「隊伍密碼」；若要單人出擊請兩格都留空。",
      partyCode: "",
      partyPass: "",
    };
  }
  if (rawCode.length > 12 || rawPass.length > 16) {
    return {
      ok: false,
      error: "隊號最多 12 字、密碼最多 16 字。",
      partyCode: "",
      partyPass: "",
    };
  }
  return { ok: true, partyCode: rawCode, partyPass: rawPass };
}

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
  return `f_${(h2 >>> 0).toString(16).padStart(8, "0")}${(h1 >>> 0).toString(16).padStart(8, "0")}`;
}

export async function buildPartyKey(partyCode, partyPass) {
  if (!partyCode || !partyPass) return "";
  const raw = `ar_ggo_party_v1::${partyCode}::${partyPass}`;
  try {
    if (window.crypto?.subtle && window.TextEncoder) {
      const buf = new TextEncoder().encode(raw);
      const hashBuf = await window.crypto.subtle.digest("SHA-256", buf);
      const hex = Array.from(new Uint8Array(hashBuf))
        .slice(0, 12)
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      return `p_${hex}`;
    }
  } catch (_) {}
  return fallbackHash(raw);
}

// 登入前檢查：同隊號密碼是否相符 + 是否已達 6 人上限（沿用單一欄位索引）
export async function validatePartyJoin(db, fb, uid, partyCode, partyKey, activeWindowMs, now) {
  if (!partyCode || !partyKey) return { ok: true, currentCount: 1 };
  try {
    const { collection, query, where, getDocs } = fb;
    const cutoff = now - activeWindowMs;
    const snap = await getDocs(query(collection(db, "players"), where("lastSeenMs", ">=", cutoff)));

    let sameKeyCount = 0;
    let passwordConflict = false;

    snap.forEach((docSnap) => {
      const d = docSnap.data();
      if (!d || d.uid === uid || !d.online) return;
      if (now - (d.lastSeenMs || 0) > activeWindowMs) return;
      if (!d.partyCode || d.partyCode !== partyCode) return;

      if (d.partyKey && d.partyKey !== partyKey) {
        passwordConflict = true;
      } else if (d.partyKey === partyKey) {
        sameKeyCount += 1;
      }
    });

    if (passwordConflict) {
      return {
        ok: false,
        error: `隊號「${partyCode}」密碼錯誤，或該隊號已被其他小隊使用。`,
        currentCount: sameKeyCount,
      };
    }
    if (sameKeyCount >= PARTY_MAX_SIZE) {
      return {
        ok: false,
        error: `小隊「${partyCode}」人數已滿（${PARTY_MAX_SIZE}/${PARTY_MAX_SIZE} 人），請更換隊號或單人部署。`,
        currentCount: sameKeyCount,
      };
    }
    return { ok: true, currentCount: sameKeyCount + 1 };
  } catch (err) {
    return {
      ok: false,
      error: `驗證小隊狀態失敗，請稍後再試：${err.message || err}`,
      currentCount: 0,
    };
  }
}

export function isAllyPlayer(player, state) {
  if (!state?.partyKey || !player) return false;
  return Boolean(player.partyKey && player.partyKey === state.partyKey);
}

export function isAllyUid(uid, state) {
  if (!state?.partyKey || !uid) return false;
  const p = state.enemies?.get?.(uid);
  return isAllyPlayer(p, state);
}

export function getOnlineAllies(state, activeWindowMs, now) {
  if (!state?.partyKey || !state.enemies) return [];
  const list = [];
  state.enemies.forEach((p) => {
    if (!isAllyPlayer(p, state)) return;
    if (!p.online) return;
    if (now - (p.lastSeenMs || 0) > activeWindowMs) return;
    list.push(p);
  });
  return list;
}

// 遊戲幣依當前在線隊員人數平分（四捨五入）
export function calcKillCoinSplit(totalCoins, teamCount) {
  const n = Math.max(1, Number(teamCount || 1));
  return Math.round(totalCoins / n);
}

export function initPartyUi(options) {
  deps = options;

  $("btn-party")?.addEventListener("click", () => {
    const st = deps.getState();
    renderPartyModal(st, deps.activeWindowMs, deps.now());
    deps.openModal?.("modal-party");
  });

  $("btn-copy-party")?.addEventListener("click", async () => {
    const st = deps.getState();
    if (!st.partyCode) return;
    const text = `隊號：${st.partyCode} / 密碼：${st.partyPass}`;
    try {
      await navigator.clipboard.writeText(text);
      deps.showToast?.(`📋 已複製「${text}」`, 1800);
    } catch (_) {
      deps.showToast?.(`👥 ${text}`, 2800);
    }
  });
}

export function updatePartyHud(state, activeWindowMs, now) {
  const inParty = Boolean(state.partyKey && state.partyCode);
  const allies = inParty ? getOnlineAllies(state, activeWindowMs, now) : [];
  const total = inParty ? Math.min(PARTY_MAX_SIZE, 1 + allies.length) : 1;

  const tag = $("hud-party-tag");
  if (tag) {
    if (inParty) {
      tag.textContent = `👥${state.partyCode} ${total}/${PARTY_MAX_SIZE}`;
      tag.classList.remove("hidden");
    } else {
      tag.textContent = "";
      tag.classList.add("hidden");
    }
  }

  const btn = $("btn-party");
  const badge = $("party-badge");
  btn?.classList.toggle("in-party", inParty);
  if (badge) {
    if (inParty) {
      badge.textContent = String(total);
      badge.classList.remove("hidden");
    } else {
      badge.classList.add("hidden");
    }
  }
}

export function renderPartyModal(state, activeWindowMs, now) {
  const inParty = Boolean(state.partyKey && state.partyCode);
  const allies = inParty ? getOnlineAllies(state, activeWindowMs, now) : [];
  const total = inParty ? 1 + allies.length : 1;

  if ($("party-modal-code")) {
    $("party-modal-code").textContent = inParty ? state.partyCode : "單人作戰";
  }
  if ($("party-modal-count")) {
    $("party-modal-count").textContent = inParty
      ? `${total} / ${PARTY_MAX_SIZE} 人`
      : "未入隊";
  }
  $("btn-copy-party")?.classList.toggle("hidden", !inParty);

  const list = $("party-member-list");
  if (!list) return;
  list.innerHTML = "";

  const rows = [
    {
      isSelf: true,
      codename: state.codename,
      hp: state.hp,
      floor: state.floor || 1,
      dead: (state.deadUntil || 0) > now,
      shielded: Boolean(state.shieldOn || (state.riotActive && (state.riotHp || 0) > 0)),
      dist: 0,
    },
    ...allies.map((a) => {
      const lat = a.dispLat ?? a.lat;
      const lng = a.dispLng ?? a.lng;
      return {
        isSelf: false,
        codename: a.codename || "隊友",
        hp: Math.max(0, Math.min(100, Number(a.hp ?? 100))),
        floor: a.floor || 1,
        dead: (a.deadUntil || 0) > now,
        shielded: Boolean(a.shieldOn || (a.riotActive && (a.riotHp || 0) > 0)),
        dist: deps?.distMeters ? Math.round(deps.distMeters(state.lat, state.lng, lat, lng)) : 0,
      };
    }).sort((x, y) => x.dist - y.dist),
  ];

  rows.forEach((m) => {
    const el = document.createElement("div");
    el.className = "party-member-row" + (m.isSelf ? " is-self" : "") + (m.dead ? " is-dead" : "");
    const statusStr = m.dead ? "💀 陣亡" : `HP ${m.hp}${m.shielded ? " 🛡️" : ""}`;
    const distStr = m.isSelf ? "自己" : `${m.dist}m`;
    el.innerHTML = `
      <div class="pm-top">
        <span class="pm-name">${m.isSelf ? "⭐ " : "🔵 "}${m.codename} [${m.floor}F]</span>
        <span class="pm-meta">${distStr} · ${statusStr}</span>
      </div>
      <div class="pm-hp-track"><div class="pm-hp-fill" style="width:${m.dead ? 0 : m.hp}%"></div></div>
    `;
    list.appendChild(el);
  });

  if (inParty && allies.length === 0) {
    const note = document.createElement("div");
    note.className = "muted center-note";
    note.textContent = "目前尚無其他隊友在線，可點上方「📋 複製邀請」分享隊號與密碼。";
    list.appendChild(note);
  }
}
