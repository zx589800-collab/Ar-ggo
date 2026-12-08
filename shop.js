// ==========================================================
// GLOBAL AR HUNT v8.5 3D - 遊戲幣經濟、商店與戰術補給模組 (shop.js)
// ==========================================================

export const STARTER_COINS = 500;
export const DAILY_SIGNIN_COIN = 100;
export const MEDKIT_COIN_REWARD = 10;
export const MEDKIT_COIN_DAILY_MAX = 10;
export const HELL_KEY_DAILY_MAX = 2;
export const AD_REVIVE_DAILY_MAX = 3;
export const KILL_COIN_REWARD = 30;
export const ADRENALINE_DURATION_MS = 30 * 1000;
export const ADRENALINE_COOLDOWN_MS = 15 * 1000;

const GUEST_STARTER_KEY = "ar_guest_starter_claimed_v1";

export const SHOP_ITEMS = [
  { id: "plate", name: "抗彈板", shortName: "抗彈板", icon: "🛡️", dot: "cyan", price: 80, cdMs: 8 * 1000, sub: "+100盾", desc: "甲值 1～299 時立即修復 +100 護甲（破甲須等 2 分鐘重置）· 冷卻 8s", inQuickBar: true, isAdrenaline: false },
  { id: "med", name: "恢復針劑", shortName: "急救針", icon: "💉", dot: "green", price: 80, cdMs: 8 * 1000, sub: "+30%血", desc: "立即回復 +30 HP（30% 血量）· 冷卻 8s", inQuickBar: true, isAdrenaline: false },
  { id: "adrA", name: "腎上腺素 A 型", shortName: "腎上腺A", buffLabel: "A型", icon: "🔴", dot: "red", price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "目標+30%", desc: "目標框與命中判定放大 30% · 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true, isAdrenaline: true },
  { id: "adrB", name: "腎上腺素 B 型", shortName: "腎上腺B", buffLabel: "B型", icon: "🟡", dot: "yellow", price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "換彈-30%", desc: "換彈速度加快 30%（時間 ×0.7）· 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true, isAdrenaline: true },
  { id: "adrC", name: "腎上腺素 C 型", shortName: "腎上腺C", buffLabel: "C型", icon: "🔵", dot: "blue", price: 100, cdMs: ADRENALINE_COOLDOWN_MS, durMs: ADRENALINE_DURATION_MS, sub: "散射-30%", desc: "減少子彈散射 30%（散佈 ×0.7）· 持續 30s / 冷卻 15s（同時限 1 種）", inQuickBar: true, isAdrenaline: true },
  { id: "dungeonKey", name: "副本鑰匙", shortName: "鑰匙", icon: "🔑", dot: "gold", price: 150, cdMs: 0, sub: "普/困用", desc: "立即跳過普通／困難據點 2 小時冷卻時間，直接開啟副本", inQuickBar: false, isAdrenaline: false },
  { id: "hellKey", name: "地獄副本鑰匙", shortName: "地獄鑰匙", icon: "🗝️", dot: "red", price: 400, cdMs: 0, dailyLimit: HELL_KEY_DAILY_MAX, dailyKey: "hellKeyBought", sub: "地獄用", desc: `立即跳過地獄級據點 4 小時冷卻時間（單日限購 ${HELL_KEY_DAILY_MAX} 支）`, inQuickBar: false, isAdrenaline: false },
];

export const QUICK_SUPPLY_ITEMS = SHOP_ITEMS.filter((it) => it.inQuickBar);
const $ = (id) => document.getElementById(id);

let deps = null;
let currentTab = "coins";
const nowMs = () => (deps?.now ? deps.now() : Date.now());

export function getTodayKey(ts = nowMs()) {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

export function createDefaultInv() {
  return { plate: 0, med: 0, adrA: 0, adrB: 0, adrC: 0, dungeonKey: 0, hellKey: 0 };
}

export function createDefaultCd() {
  return { plate: 0, med: 0, adrA: 0, adrB: 0, adrC: 0 };
}

export function normalizeInv(raw) {
  const base = createDefaultInv();
  if (!raw || typeof raw !== "object") return base;
  Object.keys(base).forEach((k) => { base[k] = Math.max(0, Number(raw[k] || 0)); });
  return base;
}

export function ensureDailyReset(state) {
  const today = getTodayKey();
  if (!state.daily || state.daily.date !== today) {
    state.daily = {
      date: today,
      signedIn: false,
      medCoinCount: 0,
      hellKeyBought: 0,
      adReviveCount: 0,
    };
  } else {
    if (typeof state.daily.medCoinCount !== "number") state.daily.medCoinCount = 0;
    if (typeof state.daily.hellKeyBought !== "number") state.daily.hellKeyBought = 0;
    if (typeof state.daily.adReviveCount !== "number") state.daily.adReviveCount = 0;
  }
  return state.daily;
}

export function getActiveAdrenaline(state, now = nowMs()) {
  if (!state.activeBuff) return null;
  if (now >= state.activeBuff.endAt) {
    state.activeBuff = null;
    return null;
  }
  return state.activeBuff.id;
}

export function claimStarterCoins(state, isGoogle, cloudClaimed) {
  if (cloudClaimed) {
    state.starterClaimed = true;
    return false;
  }
  if (!isGoogle) {
    try {
      if (localStorage.getItem(GUEST_STARTER_KEY) === "1") {
        state.starterClaimed = true;
        return false;
      }
      localStorage.setItem(GUEST_STARTER_KEY, "1");
    } catch (_) {}
  }
  state.coins = (state.coins || 0) + STARTER_COINS;
  state.starterClaimed = true;
  return true;
}

export function addCoins(state, amount, reason = "") {
  const n = Math.round(Number(amount || 0));
  if (n <= 0) return;
  state.coins = (state.coins || 0) + n;
  if (reason && deps?.showToast) deps.showToast(`🪙 +${n} 遊戲幣（${reason}）`, 1800);
}

export function initShopUi(options) {
  deps = options;
  $("tab-shop-pts")?.addEventListener("click", () => switchShopTab("pts"));
  $("tab-shop-coins")?.addEventListener("click", () => switchShopTab("coins"));

  $("btn-daily-signin")?.addEventListener("click", () => {
    const st = deps.getState();
    const daily = ensureDailyReset(st);
    if (daily.signedIn) { deps.showToast("📅 今日已完成簽到"); return; }
    daily.signedIn = true;
    st.coins += DAILY_SIGNIN_COIN;
    deps.playTone?.("hit");
    deps.showToast(`📅 簽到成功！獲得 +${DAILY_SIGNIN_COIN} 遊戲幣`, 2000);
    renderShopModal();
    deps.syncSelf?.(true);
  });

  $("btn-toggle-supply")?.addEventListener("click", () => {
    const st = deps.getState();
    st.supplyOpen = !st.supplyOpen;
    updateSupplyDockVisibility(st);
  });
}

function updateSupplyDockVisibility(st) {
  const strip = $("supply-strip");
  const btn = $("btn-toggle-supply");
  if (strip) strip.classList.toggle("hidden", !st.supplyOpen);
  if (btn) {
    btn.classList.toggle("open", st.supplyOpen);
    btn.textContent = st.supplyOpen ? "🎒 補給 ▾" : "🎒 補給 ▸";
  }
}

export function switchShopTab(tab) {
  currentTab = tab === "pts" ? "pts" : "coins";
  $("tab-shop-pts")?.classList.toggle("active", currentTab === "pts");
  $("tab-shop-coins")?.classList.toggle("active", currentTab === "coins");
  $("shop-panel-pts")?.classList.toggle("hidden", currentTab !== "pts");
  $("shop-panel-coins")?.classList.toggle("hidden", currentTab !== "coins");
  renderShopModal();
}

export function openShopModal(defaultTab) {
  if (defaultTab) currentTab = defaultTab;
  switchShopTab(currentTab);
  deps?.openModal?.("modal-shop");
}

export function renderShopModal() {
  if (!deps) return;
  const st = deps.getState();
  const daily = ensureDailyReset(st);

  if ($("shop-pts")) $("shop-pts").textContent = st.points;
  if ($("shop-rockets")) $("shop-rockets").textContent = st.rockets;
  if ($("shop-revives")) $("shop-revives").textContent = st.revives;
  if ($("shop-coins")) $("shop-coins").textContent = st.coins;
  if ($("daily-med-info")) {
    $("daily-med-info").textContent = `今日醫療包賺幣：${daily.medCoinCount}/${MEDKIT_COIN_DAILY_MAX} 次（每次 +${MEDKIT_COIN_REWARD}）`;
  }
  const signBtn = $("btn-daily-signin");
  if (signBtn) {
    signBtn.disabled = daily.signedIn;
    signBtn.textContent = daily.signedIn ? "✅ 今日已簽到" : `📅 每日簽到 +${DAILY_SIGNIN_COIN}`;
  }

  const list = $("coin-shop-list");
  if (!list) return;
  list.innerHTML = "";
  SHOP_ITEMS.forEach((item) => {
    const owned = st.inv[item.id] || 0;
    const hasLimit = Boolean(item.dailyLimit && item.dailyKey);
    const boughtToday = hasLimit ? (daily[item.dailyKey] || 0) : 0;
    const soldOut = hasLimit && boughtToday >= item.dailyLimit;
    const limitTag = hasLimit ? ` · 今日 ${boughtToday}/${item.dailyLimit}` : "";

    const row = document.createElement("div");
    row.className = "shop-item";
    row.innerHTML = `
      <div class="shop-item-info">
        <b>${item.icon} ${item.name}</b>（持有：<span class="coin-num">${owned}</span>${limitTag}）
        <div class="muted">${item.desc}</div>
      </div>
      <button type="button" class="btn-mini gold js-buy-item">${soldOut ? "今日已滿" : `${item.price} 幣`}</button>`;
    const btn = row.querySelector(".js-buy-item");
    if (soldOut) {
      if (btn) btn.disabled = true;
    } else if (st.coins < item.price) {
      btn?.classList.add("cant-afford");
    }
    btn?.addEventListener("click", () => buyCoinItem(item));
    list.appendChild(row);
  });
}

function buyCoinItem(item) {
  const st = deps.getState();
  const daily = ensureDailyReset(st);

  if (item.dailyLimit && item.dailyKey) {
    const bought = daily[item.dailyKey] || 0;
    if (bought >= item.dailyLimit) {
      deps.showToast(`⏳ ${item.name}今日已達限購上限 (${item.dailyLimit}/${item.dailyLimit})，明日重置`, 1800);
      return;
    }
  }
  if (st.coins < item.price) {
    deps.showToast(`🪙 遊戲幣不足（需要 ${item.price} 幣）`, 1400);
    return;
  }

  st.coins -= item.price;
  st.inv[item.id] = (st.inv[item.id] || 0) + 1;
  if (item.dailyLimit && item.dailyKey) {
    daily[item.dailyKey] = (daily[item.dailyKey] || 0) + 1;
  }

  deps.playTone?.("hit");
  const quotaMsg = item.dailyLimit && item.dailyKey
    ? ` · 今日 ${daily[item.dailyKey]}/${item.dailyLimit}`
    : "";
  deps.showToast(`✅ 已購買 ${item.name}（持有 ${st.inv[item.id]}${quotaMsg}）`, 1400);
  renderShopModal();
  renderSupplyStrip();
  deps.syncSelf?.(true);
}

export function useSupplyItem(itemId) {
  const st = deps.getState();
  const now = nowMs();
  if (!st.inGame || now < st.deadUntil) return;

  const item = SHOP_ITEMS.find((it) => it.id === itemId);
  if (!item || !item.inQuickBar) return;
  if ((st.inv[item.id] || 0) <= 0) {
    deps.showToast(`${item.icon} 沒有${item.name}，請至遊戲幣商店購買`, 1500);
    return;
  }

  if (item.id === "plate") {
    if (now < st.riotBrokenUntil || st.riotHp <= 0) {
      deps.showToast(`💥 已破甲！須等 2 分鐘重置（剩 ${deps.fmtMMSS(Math.max(0, st.riotBrokenUntil - now))}）`, 1800);
      return;
    }
    if (st.riotHp >= deps.RIOT_MAX_HP) {
      deps.showToast(`🛡️ 防爆盾耐久已滿 (${deps.RIOT_MAX_HP}/${deps.RIOT_MAX_HP})`, 1200);
      return;
    }
    const cdLeft = (st.itemCdUntil.plate || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 抗彈板冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.plate -= 1;
    const before = st.riotHp;
    st.riotHp = Math.min(deps.RIOT_MAX_HP, st.riotHp + 100);
    st.itemCdUntil.plate = now + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`🛡️ 已插抗彈板 +${st.riotHp - before}（${st.riotHp}/${deps.RIOT_MAX_HP}）`, 1500);
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.id === "med") {
    if (st.hp >= 100) { deps.showToast("💚 血量已滿 (100/100)", 1200); return; }
    const cdLeft = (st.itemCdUntil.med || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ 恢復針劑冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv.med -= 1;
    const before = st.hp;
    st.hp = Math.min(100, st.hp + 30);
    st.itemCdUntil.med = now + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`💉 已施打恢復針劑 +${st.hp - before} HP`, 1500);
    renderSupplyStrip(); deps.updateHudDom?.(); deps.syncSelf?.(true);
    return;
  }

  if (item.isAdrenaline) {
    const activeId = getActiveAdrenaline(st, now);
    if (activeId) {
      const rem = Math.ceil((st.activeBuff.endAt - now) / 1000);
      deps.showToast(`⚠️ 同時僅限 1 種功能針劑生效（${st.activeBuff.label} 剩 ${rem}s）`, 1600);
      return;
    }
    const cdLeft = (st.itemCdUntil[item.id] || 0) - now;
    if (cdLeft > 0) { deps.showToast(`⏳ ${item.name} 冷卻中（剩 ${Math.ceil(cdLeft / 1000)}s）`, 1200); return; }
    st.inv[item.id] -= 1;
    const endAt = now + item.durMs;
    st.activeBuff = { id: item.id, label: item.buffLabel, dot: item.dot, endAt };
    st.itemCdUntil[item.id] = endAt + item.cdMs;
    deps.playTone?.("hit");
    deps.showToast(`${item.icon} ${item.name} 啟動！${item.sub}（30s）`, 1800);
    renderSupplyStrip(); updateSupplyAndBuffTimers(st, now); deps.syncSelf?.(true);
  }
}

export function renderSupplyStrip() {
  if (!deps) return;
  const st = deps.getState();
  updateSupplyDockVisibility(st);
  const wrap = $("supply-strip");
  if (!wrap) return;
  wrap.innerHTML = "";
  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const count = st.inv[item.id] || 0;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `sp-slot dot-${item.dot}` + (count <= 0 ? " empty" : "");
    btn.dataset.itemId = item.id;
    btn.innerHTML = `
      <i class="sp-dot ${item.dot}"></i>
      <span class="sp-name">${item.shortName}</span>
      <span class="sp-sub">${item.sub} · x${count}</span>`;
    btn.addEventListener("click", () => useSupplyItem(item.id));
    wrap.appendChild(btn);
  });
}

export function updateSupplyAndBuffTimers(st, now) {
  const pill = $("hud-buff-pill");
  const activeId = getActiveAdrenaline(st, now);
  if (pill) {
    if (activeId && st.activeBuff) {
      const rem = Math.max(1, Math.ceil((st.activeBuff.endAt - now) / 1000));
      pill.className = `buff-pill ${st.activeBuff.dot}`;
      pill.innerHTML = `<i class="bp-dot"></i>${st.activeBuff.label} ${rem}s`;
    } else {
      pill.className = "buff-pill hidden";
      pill.textContent = "";
    }
  }
  if (!st.supplyOpen) return;
  const wrap = $("supply-strip");
  if (!wrap) return;

  QUICK_SUPPLY_ITEMS.forEach((item) => {
    const btn = wrap.querySelector(`.sp-slot[data-item-id="${item.id}"]`);
    if (!btn) return;
    const subEl = btn.querySelector(".sp-sub");
    const count = st.inv[item.id] || 0;
    const isThisActive = activeId === item.id;
    const cdUntil = st.itemCdUntil[item.id] || 0;
    const inCd = !isThisActive && now < cdUntil;
    const blockedByOther = item.isAdrenaline && activeId && !isThisActive;
    const brokenPlate = item.id === "plate" && (now < st.riotBrokenUntil || st.riotHp <= 0);

    btn.classList.toggle("buff-active", isThisActive);
    btn.classList.toggle("on-cd", inCd || Boolean(blockedByOther) || brokenPlate);
    btn.classList.toggle("empty", count <= 0 && !isThisActive);
    if (!subEl) return;
    if (isThisActive) {
      subEl.textContent = `生效 ${Math.max(1, Math.ceil((st.activeBuff.endAt - now) / 1000))}s · x${count}`;
    } else if (brokenPlate) {
      subEl.textContent = `破甲 · x${count}`;
    } else if (inCd) {
      subEl.textContent = `CD ${Math.max(1, Math.ceil((cdUntil - now) / 1000))}s · x${count}`;
    } else {
      subEl.textContent = `${item.sub} · x${count}`;
    }
  });
}
