// ==========================================================
// GLOBAL AR HUNT v8.1 3D - 獨立戰術地圖模組 (map.js)
// 使用 Leaflet + CARTO 暗黑底圖（可切換 OSM 街道底圖）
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
      color: st.rocketEquipped ? "#fb923c" : "#2ef2b8",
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
    color: "#2ef2b8",
    weight: 1,
    opacity: 0.45,
    dashArray: "5 5",
    fillColor: "#2ef2b8",
    fillOpacity: 0.03,
    interactive: false,
  }).addTo(mapInst);

  selfAccCircle = L.circle([state.lat, state.lng], {
    radius: Math.min(state.accuracy || 15, 120),
    color: "#38bdf8",
    weight: 1,
    opacity: 0.35,
    fillColor: "#38bdf8",
    fillOpacity: 0.09,
    interactive: false,
  }).addTo(mapInst);

  fovCone = L.polygon(buildConeLatLngs(state.lat, state.lng, state.heading, 90, FOV_H_DEG), {
    color: "#2ef2b8",
    weight: 0,
    fillColor: "#2ef2b8",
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
    fillColor: "#2ef2b8",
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
    const col = item.color || "#a855f7";
    if (item.radiusM) {
      L.circle([item.lat, item.lng], {
        radius: item.radiusM,
        color: col,
        weight: 1.5,
        dashArray: "4 4",
        fillColor: col,
        fillOpacity: 0.12,
      }).addTo(dungeonGroup);
    }
    const m = L.circleMarker([item.lat, item.lng], {
      radius: 8,
      color: "#fff",
      weight: 2,
      fillColor: col,
      fillOpacity: 0.9,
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
  // 確保從 hidden 顯示後 Leaflet 正確重新計算尺寸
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

// 預留給未來 dungeon.js 呼叫的副本圖釘掛勾
export function setDungeonMarkers(items = []) {
  pendingDungeonItems = items;
  renderDungeonMarkers();
}

export function updateTacMap(state, force = false) {
  if (!isOpen || !mapInst || !window.L) return;
  const now = Date.now();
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

  // 頂部狀態列
  const gpsEl = $("map-gps-info");
  if (gpsEl) {
    const accStr = state.hasGps ? `±${Math.round(state.accuracy)}m` : "--";
    gpsEl.textContent = `GPS ${accStr} · ${String(Math.round(state.heading)).padStart(3, "0")}° · 在線 ${state.enemies.size + 1}`;
  }

  // 更新實體（醫療包、敵人、測試標靶）
  entityGroup.clearLayers();

  state.medkits.forEach((m) => {
    const d = Math.round(deps.distMeters(state.lat, state.lng, m.lat, m.lng));
    L.circleMarker([m.lat, m.lng], {
      radius: 5,
      color: "#ecfdf5",
      weight: 1.5,
      fillColor: "#10b981",
      fillOpacity: 0.95,
    })
      .bindTooltip(`MED ${d}m`, { direction: "top", offset: [0, -4] })
      .addTo(entityGroup);
  });

  state.enemies.forEach((e) => {
    if ((e.deadUntil || 0) > now) return;
    const lat = e.dispLat ?? e.lat;
    const lng = e.dispLng ?? e.lng;
    const d = Math.round(deps.distMeters(state.lat, state.lng, lat, lng));
    const shielded = e.shieldOn || (e.riotActive && (e.riotHp || 0) > 0);
    L.circleMarker([lat, lng], {
      radius: 7,
      color: "#ffffff",
      weight: 1.8,
      fillColor: shielded ? "#38bdf8" : "#ff4d5e",
      fillOpacity: 0.95,
    })
      .bindTooltip(`${e.codename || "敵人"} [${e.floor || 1}F] · ${d}m`, {
        permanent: d <= 120,
        direction: "top",
        offset: [0, -6],
        className: "map-enemy-tip",
      })
      .addTo(entityGroup);
  });

  if (state.targetsEnabled) {
    state.targets.forEach((t) => {
      const d = Math.round(deps.distMeters(state.lat, state.lng, t.lat, t.lng));
      L.circleMarker([t.lat, t.lng], {
        radius: 6,
        color: "#fffbeb",
        weight: 1.5,
        fillColor: "#f59e0b",
        fillOpacity: 0.9,
      })
        .bindTooltip(`${t.codename} · ${d}m`, { direction: "top", offset: [0, -5] })
        .addTo(entityGroup);
    });
  }

  // 更新戰術特效（煙霧、飛行中手榴彈與火箭）
  fxGroup.clearLayers();
  state.smokes.forEach((s) => {
    L.circle([s.lat, s.lng], {
      radius: SMOKE_RADIUS_M,
      color: "#cbd5e1",
      weight: 1,
      fillColor: "#94a3b8",
      fillOpacity: 0.5,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingGrenades.forEach((g) => {
    L.circleMarker([g.lat, g.lng], {
      radius: 5,
      color: g.type === "flash" ? "#fde047" : "#e2e8f0",
      weight: 2,
      fillOpacity: 0.7,
      interactive: false,
    }).addTo(fxGroup);
  });

  state.flyingRockets.forEach((rk) => {
    L.circle([rk.lat, rk.lng], {
      radius: ROCKET_BLAST_M,
      color: "#fb923c",
      weight: 1.5,
      dashArray: "3 3",
      fillColor: "#fb923c",
      fillOpacity: 0.25,
      interactive: false,
    }).addTo(fxGroup);
  });

  // 裝備火箭時：畫出預覽射線與 15m 爆傷圈
  rocketGroup.clearLayers();
  if (state.rocketEquipped) {
    const dest = deps.offsetLatLng(state.lat, state.lng, state.rocketDist, state.heading);
    const danger = state.rocketDist <= ROCKET_BLAST_M;
    const col = danger ? "#ff4d5e" : "#fb923c";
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
