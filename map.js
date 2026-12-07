// ==========================================================
// GLOBAL AR HUNT v8.4 3D - 獨立戰術地圖模組 (map.js)
// 使用 Leaflet + CARTO 暗黑底圖（可切換 OSM 街道底圖）
// 配色：隊友藍 / 敵人紅 / 護盾綠 / 副本敵人黑 / 閃光統一黃
// ==========================================================

const TILE_URLS = {
  dark: {
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attr: "&copy; OpenStreetMap &copy; CARTO",
    label: "🌙 暗黑",
  },
  street: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attr: "&copy; OpenStreetMap",
    label: "☀️ 街道",
  },
};

const COLORS = {
  self: "#2ef2b8",
  ally: "#38bdf8",
  enemy: "#ff4d5e",
  shield: "#22c55e",
  dungeonEnemy: "#0a0a0a",
  medkit: "#10b981",
  target: "#f59e0b",
  flash: "#fde047",
  smoke: "#cbd5e1",
  rocket: "#fb923c",
};

const RADAR_RANGE_M = 300;
const ROCKET_BLAST_M = 15;
const SMOKE_RADIUS_M = 12;
const FOV_H_DEG = 58;
const UPDATE_INTERVAL_MS = 240;

let mapInst = null;
let tileLayer = null;
let tileMode = localStorage.getItem("ar_map_style") === "street" ? "street" : "dark";
let isOpen = false;
let autoFollow = true;
let lastUpdateMs = 0;
let alertTimer = null;

// 圖層群組
let selfMarker = null;
let selfAccCircle = null;
let radarCircle = null;
let fovCone = null;
let entityGroup = null;
let fxGroup = null;
let rocketGroup = null;
let dungeonGroup = null;
let customTapMarker = null;
let pendingDungeonItems = [];

// 由 game.js 注入的輔助函式與回呼
let deps = null;

const $ = (id) => document.getElementById(id);

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

function nowMs() {
  return typeof deps?.now === "function" ? deps.now() : Date.now();
}

function checkIsAlly(player, state) {
  if (typeof deps?.isAlly === "function") return Boolean(deps.isAlly(player));
  return Boolean(state?.partyKey && player?.partyKey && player.partyKey === state.partyKey);
}

function buildConeLatLngs(lat, lng, headingDeg, rangeM, fovDeg) {
  const pts = [[lat, lng]];
  const steps = 10;
  const start = headingDeg - fovDeg / 2;
  for (let i = 0; i <= steps; i++) {
    const br = start + (fovDeg * i) / steps;
    const p = deps.offsetLatLng(lat, lng, rangeM, br);
    pts.push([p.lat, p.lng]);
  }
  pts.push([lat, lng]);
  return pts;
}

function applyTileLayer() {
  if (!mapInst || !window.L) return;
  if (tileLayer) {
    mapInst.removeLayer(tileLayer);
    tileLayer = null;
  }
  const cfg = TILE_URLS[tileMode] || TILE_URLS.dark;
  tileLayer = window.L.tileLayer(cfg.url, {
    maxZoom: 19,
    attribution: cfg.attr,
    subdomains: "abcd",
  }).addTo(mapInst);
  const btn = $("btn-map-style");
  if (btn) btn.textContent = tileMode === "dark" ? "☀️ 街道" : "🌙 暗黑";
}

function ensureMapInstance(state) {
  if (mapInst) return true;
  if (!window.L) {
    deps?.showToast?.("⚠️ 地圖套件載入失敗，請確認網路連線");
    return false;
  }
  const container = $("tac-map");
  if (!container) return false;

  const L = window.L;
  mapInst = L.map(container, {
    center: [state.lat, state.lng],
    zoom: 17,
    zoomControl: false,
    attributionControl: true,
    preferCanvas: true,
  });

  applyTileLayer();

  // 玩家拖曳地圖時自動暫停跟隨，方便查看遠處巷弄
  mapInst.on("dragstart", () => {
    autoFollow = false;
    updateFollowBtn();
  });

  // 點擊地圖：量測距離；若正裝備火箭則直接設定射距（0~300m）
  mapInst.on("click", (e) => {
    const st = deps.getState();
    const clickLat = e.latlng.lat;
    const clickLng = e.latlng.lng;
    const d = deps.distMeters(st.lat, st.lng, clickLat, clickLng);
    const br = Math.round(deps.bearingDeg(st.lat, st.lng, clickLat, clickLng));
    const rounded = Math.round(d);

    const info = $("map-dist-info");
    if (info) {
      info.textContent = `標記：${rounded}m · ${String(br).padStart(3, "0")}°`;
    }

    if (customTapMarker) mapInst.removeLayer(customTapMarker);
    customTapMarker = L.circleMarker([clickLat, clickLng], {
      radius: 5,
      color: st.rocketEquipped ? COLORS.rocket : COLORS.self,
      weight: 2,
      fillOpacity: 0.4,
    }).addTo(mapInst);

    if (st.rocketEquipped) {
      const clampedDist = clamp(rounded, 0, RADAR_RANGE_M);
      deps.onSetRocketDist?.(clampedDist);
      deps.showToast?.(`🚀 已依地圖點選設定射距 ${clampedDist}m（方位 ${br}°）`, 1800);
      updateTacMap(st, true);
    }
  });

  // 建立常駐圖層
  radarCircle = L.circle([state.lat, state.lng], {
    radius: RADAR_RANGE_M,
    color: COLORS.self,
    weight: 1,
    opacity: 0.45,
    dashArray: "5 5",
    fillColor: COLORS.self,
    fillOpacity: 0.03,
    interactive: false,
  }).addTo(mapInst);

  selfAccCircle = L.circle([state.lat, state.lng], {
    radius: Math.min(state.accuracy || 15, 120),
    color: COLORS.self,
    weight: 1,
    opacity: 0.3,
    fillColor: COLORS.self,
    fillOpacity: 0.08,
    interactive: false,
  }).addTo(mapInst);

  fovCone = L.polygon(buildConeLatLngs(state.lat, state.lng, state.heading, 90, FOV_H_DEG), {
    color: COLORS.self,
    weight: 0,
    fillColor: COLORS.self,
    fillOpacity: 0.18,
    interactive: false,
  }).addTo(mapInst);

  fxGroup = L.layerGroup().addTo(mapInst);
  dungeonGroup = L.layerGroup().addTo(mapInst);
  rocketGroup = L.layerGroup().addTo(mapInst);
  entityGroup = L.layerGroup().addTo(mapInst);

  selfMarker = L.circleMarker([state.lat, state.lng], {
    radius: 7,
    color: "#ffffff",
    weight: 2.5,
    fillColor: COLORS.self,
    fillOpacity: 1,
  }).addTo(mapInst);

  renderDungeonMarkers();
  return true;
}

function updateFollowBtn() {
  const btn = $("btn-map-follow");
  if (!btn) return;
  btn.classList.toggle("active", autoFollow);
  btn.textContent = autoFollow ? "🔒 跟隨：開" : "🔓 跟隨：關";
}

function renderDungeonMarkers() {
  if (!dungeonGroup || !window.L) return;
  const L = window.L;
  dungeonGroup.clearLayers();
  pendingDungeonItems.forEach((item) => {
    const isEnemy = Boolean(item.isEnemy || item.type === "enemy");
    const col = item.color || (isEnemy ? COLORS.dungeonEnemy : "#a855f7");
    if (item.radiusM) {
      L.circle([item.lat, item.lng], {
        radius: item.radiusM,
        color: isEnemy ? "#e2e8f0" : col,
        weight: 1.5,
        dashArray: "4 4",
        fillColor: col,
        fillOpacity: isEnemy ? 0.28 : 0.12,
      }).addTo(dungeonGroup);
    }
    const m = L.circleMarker([item.lat, item.lng], {
      radius: isEnemy ? 7 : 8,
      color: "#ffffff",
      weight: isEnemy ? 2.2 : 2,
      fillColor: col,
      fillOpacity: 0.95,
    }).addTo(dungeonGroup);
    if (item.label) {
      m.bindTooltip(item.label, { direction: "top", offset: [0, -6] });
    }
    if (typeof item.onClick === "function") {
      m.on("click", (ev) => {
        L.DomEvent.stopPropagation(ev);
        item.onClick(item);
      });
    }
  });
}

// ── 對外公開 API ──

export function initTacMap(options) {
  deps = options;

  $("btn-map-close")?.addEventListener("click", () => closeTacMap());
  $("map-alert-banner")?.addEventListener("click", () => closeTacMap());

  $("btn-map-center")?.addEventListener("click", () => {
    const st = deps.getState();
    autoFollow = true;
    updateFollowBtn();
    if (mapInst) mapInst.setView([st.lat, st.lng], Math.max(mapInst.getZoom(), 17), { animate: true });
  });

  $("btn-map-follow")?.addEventListener("click", () => {
    autoFollow = !autoFollow;
    updateFollowBtn();
    if (autoFollow && mapInst) {
      const st = deps.getState();
      mapInst.panTo([st.lat, st.lng], { animate: true });
    }
  });

  $("btn-map-style")?.addEventListener("click", () => {
    tileMode = tileMode === "dark" ? "street" : "dark";
    localStorage.setItem("ar_map_style", tileMode);
    applyTileLayer();
  });

  updateFollowBtn();
}

export function openTacMap() {
  if (!deps) return;
  const st = deps.getState();
  const overlay = $("map-overlay");
  if (!overlay) return;

  overlay.classList.remove("hidden");
  isOpen = true;
  autoFollow = true;
  updateFollowBtn();

  const ok = ensureMapInstance(st);
  if (!ok) return;

  mapInst.setView([st.lat, st.lng], 17, { animate: false });
  requestAnimationFrame(() => mapInst?.invalidateSize());
  setTimeout(() => mapInst?.invalidateSize(), 100);
  updateTacMap(st, true);
}

export function closeTacMap() {
  isOpen = false;
  $("map-overlay")?.classList.add("hidden");
  $("map-alert-banner")?.classList.add("hidden");
}

export function isTacMapOpen() {
  return isOpen;
}

export function showMapAlert(text) {
  if (!isOpen) return;
  const banner = $("map-alert-banner");
  if (!banner) return;
  banner.textContent = text || "⚠️ 遭受攻擊！點此立即返回戰場";
  banner.classList.remove("hidden");
  if (alertTimer) clearTimeout(alertTimer);
  alertTimer = setTimeout(() => banner.classList.add("hidden"), 4500);
}

// 預留給未來 dungeon.js 呼叫的副本圖釘掛勾（副本敵人設 isEnemy: true 會顯示黑底白框）
export function setDungeonMarkers(items = []) {
  pendingDungeonItems = items;
  renderDungeonMarkers();
}

export function updateTacMap(state, force = false) {
  if (!isOpen || !mapInst || !window.L) return;
  const now = nowMs();
  if (!force && now - lastUpdateMs < UPDATE_INTERVAL_MS) return;
  lastUpdateMs = now;

  const L = window.L;
  const pos = [state.lat, state.lng];

  selfMarker.setLatLng(pos);
  radarCircle.setLatLng(pos);
  selfAccCircle.setLatLng(pos);
  selfAccCircle.setRadius(clamp(state.accuracy || 15, 4, 120));
  fovCone.setLatLngs(buildConeLatLngs(state.lat, state.lng, state.heading, 85, FOV_H_DEG));

  if (autoFollow) {
    mapInst.panTo(pos, { animate: false });
  }

  // 更新實體（醫療包、隊友、敵人、預留副本敵人、測試標靶）
  entityGroup.clearLayers();

  state.medkits.forEach((m) => {
    const d = Math.round(deps.distMeters(state.lat, state.lng, m.lat, m.lng));
    L.circleMarker([m.lat, m.lng], {
      radius: 5,
      color: "#ecfdf5",
      weight: 1.5,
      fillColor: COLORS.medkit,
      fillOpacity: 0.95,
    })
      .bindTooltip(`MED ${d}m`, { direction: "top", offset: [0, -4] })
      .addTo(entityGroup);
  });

  let allyCount = 0;
  state.enemies.forEach((e) => {
    const isAlly = checkIsAlly(e, state);
    if (isAlly) allyCount += 1;
    if ((e.deadUntil || 0) > now) return;

    const lat = e.dispLat ?? e.lat;
    const lng = e.dispLng ?? e.lng;
    const d = Math.round(deps.distMeters(state.lat, state.lng, lat, lng));
    const shielded = Boolean(e.shieldOn || (e.riotActive && (e.riotHp || 0) > 0));
    const shieldTag = shielded ? " 🛡️" : "";

    if (isAlly) {
      // 隊友：藍色填滿（開盾時亮綠色外框）
      L.circleMarker([lat, lng], {
        radius: 7.5,
        color: shielded ? COLORS.shield : "#ffffff",
        weight: shielded ? 2.6 : 1.8,
        fillColor: COLORS.ally,
        fillOpacity: 0.98,
      })
        .bindTooltip(`[隊] ${e.codename || "隊友"} [${e.floor || 1}F]${shieldTag} · ${d}m`, {
          permanent: true,
          direction: "top",
          offset: [0, -6],
          className: "map-ally-tip",
        })
        .addTo(entityGroup);
    } else {
      // 敵人：紅色填滿（開盾時改綠色填滿＋紅色外框）
      L.circleMarker([lat, lng], {
        radius: 7,
        color: shielded ? COLORS.enemy : "#ffffff",
        weight: shielded ? 2.4 : 1.8,
        fillColor: shielded ? COLORS.shield : COLORS.enemy,
        fillOpacity: 0.95,
      })
        .bindTooltip(`${e.codename || "敵人"} [${e.floor || 1}F]${shieldTag} · ${d}m`, {
          permanent: d <= 120,
          direction: "top",
          offset: [0, -6],
          className: "map-enemy-tip",
        })
        .addTo(entityGroup);
    }
  });

  // 頂部狀態列
  const gpsEl = $("map-gps-info");
  if (gpsEl) {
    const accStr = state.hasGps ? `±${Math.round(state.accuracy)}m` : "--";
    const allyStr = allyCount > 0 ? ` · 隊友 ${allyCount}` : "";
    gpsEl.textContent = `GPS ${accStr} · ${String(Math.round(state.heading)).padStart(3, "0")}° · 在線 ${state.enemies.size + 1}${allyStr}`;
  }

  // 預留給未來 dungeon.js 的副本敵人（黑色填滿＋白框，暗黑底圖也看得到）
  if (state.dungeonEnemies && typeof state.dungeonEnemies.forEach === "function") {
    state.dungeonEnemies.forEach((mob) => {
      if ((mob.hp ?? 1) <= 0) return;
      const d = Math.round(deps.distMeters(state.lat, state.lng, mob.lat, mob.lng));
      L.circleMarker([mob.lat, mob.lng], {
        radius: mob.isBoss ? 9 : 6.5,
        color: "#ffffff",
        weight: mob.isBoss ? 2.5 : 1.8,
        fillColor: COLORS.dungeonEnemy,
        fillOpacity: 0.96,
      })
        .bindTooltip(`${mob.name || "副本敵人"} · ${d}m`, {
          permanent: Boolean(mob.isBoss),
          direction: "top",
          offset: [0, -6],
        })
        .addTo(entityGroup);
    });
  }

  if (state.targetsEnabled) {
    state.targets.forEach((t) => {
      const d = Math.round(deps.distMeters(state.lat, state.lng, t.lat, t.lng));
      const shielded = Boolean(t.riotActive && (t.riotHp || 0) > 0);
      L.circleMarker([t.lat, t.lng], {
        radius: 6,
        color: shielded ? COLORS.shield : "#fffbeb",
        weight: shielded ? 2.2 : 1.5,
        fillColor: shielded ? COLORS.shield : COLORS.target,
        fillOpacity: 0.9,
      })
        .bindTooltip(`${t.codename}${shielded ? " 🛡️" : ""} · ${d}m`, { direction: "top", offset: [0, -5] })
        .addTo(entityGroup);
    });
  }

  // 更新戰術特效（煙霧、飛行中手榴彈與火箭；閃光彈統一黃色不區分敵我）
  fxGroup.clearLayers();
  state.smokes.forEach((s) => {
    L.circle([s.lat, s.lng], {
      radius: SMOKE_RADIUS_M,
      color: COLORS.smoke,
      weight: 1,
      fillColor: "#94a3b8",
      fillOpacity: 0.5,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingGrenades.forEach((g) => {
    L.circleMarker([g.lat, g.lng], {
      radius: 5,
      color: g.type === "flash" ? COLORS.flash : "#e2e8f0",
      weight: 2,
      fillColor: g.type === "flash" ? COLORS.flash : "#e2e8f0",
      fillOpacity: 0.75,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingRockets.forEach((rk) => {
    L.circle([rk.lat, rk.lng], {
      radius: ROCKET_BLAST_M,
      color: COLORS.rocket,
      weight: 1.5,
      dashArray: "3 3",
      fillColor: COLORS.rocket,
      fillOpacity: 0.25,
      interactive: false,
    }).addTo(fxGroup);
  });

  // 裝備火箭時：畫出預覽射線與 15m 爆傷圈
  rocketGroup.clearLayers();
  if (state.rocketEquipped) {
    const dest = deps.offsetLatLng(state.lat, state.lng, state.rocketDist, state.heading);
    const danger = state.rocketDist <= ROCKET_BLAST_M;
    const col = danger ? COLORS.enemy : COLORS.rocket;
    L.polyline([pos, [dest.lat, dest.lng]], {
      color: col,
      weight: 2,
      dashArray: "6 4",
      interactive: false,
    }).addTo(rocketGroup);
    L.circle([dest.lat, dest.lng], {
      radius: ROCKET_BLAST_M,
      color: col,
      weight: 2,
      dashArray: "4 3",
      fillColor: col,
      fillOpacity: danger ? 0.32 : 0.22,
      interactive: false,
    }).addTo(rocketGroup);
  }
}
