// ==========================================================
// GLOBAL AR HUNT v8.5 3D - Canvas 原生像素敵人模組 (sprites.js)
// 0 圖片檔 / 0 額外流量 / 2 格動態幀 / 支援蓄力與暈眩特效
// ==========================================================

// 色碼對照：
// . 透明 | W 白外框 | B 黑主體 | D 深灰裝甲 | E 眼/鏡紅光
// G 武器金屬 | S 盾牌主色 | H 盾牌亮邊 | O Boss 能量核心

const SPRITES = {
  rusher: [
    [
      "....WWWW....",
      "...WBBBBW...",
      "...WBEEBW...",
      "...WBBBBW...",
      "..WWDDDDWW..",
      ".WBBBBBBBBW.",
      "WBBWBBBBWGGW",
      "WBW.WBBW.WGW",
      ".W..WBBW..W.",
      "...WBBBBW...",
      "..WBBWWBBW..",
      "..WBBW.WBBW.",
      ".WBBW...WW..",
      ".WWW........",
    ],
    [
      "............",
      "....WWWW....",
      "...WBBBBW...",
      "...WBEEBW...",
      "...WBBBBW...",
      "..WWDDDDWW..",
      ".WBBBBBBBBW.",
      "WBBWBBBBWGGW",
      "WBW.WBBW..W.",
      "...WBBBBW...",
      "..WBBWWBBW..",
      ".WBBW.WBBW..",
      "..WW...WBBW.",
      "........WWW.",
    ],
  ],

  shooter: [
    [
      "....WWWW......",
      "...WBBBBW.....",
      "...WBEBBW.....",
      "...WBBBBW.....",
      "..WWDDDDWW....",
      ".WBBBBBBBBW.E.",
      "WBBWBBBBWGGGGW",
      "WBW.WBBWWGGGGW",
      ".W..WBBW..WW..",
      "...WBBBBW.....",
      "...WBBWBBW....",
      "...WBBWBBW....",
      "...WBBWBBW....",
      "...WWW.WWW....",
    ],
    [
      "....WWWW......",
      "...WBBBBW.....",
      "...WBEBBW.....",
      "...WBBBBW.....",
      "..WWDDDDWW....",
      ".WBBBBBBBBW...",
      "WBBWBBBBWGGGGW",
      "WBW.WBBWWGGGGW",
      ".W..WBBW..WW..",
      "...WBBBBW.....",
      "...WBBWBBW....",
      "..WBBW.WBBW...",
      "..WBBW.WBBW...",
      "..WWW...WWW...",
    ],
  ],

  shield: [
    [
      ".....WWWW.....",
      "....WBBBBW....",
      "WWWWWBEEBW....",
      "WHSSWBBBBW....",
      "WHSSWDDDDWW...",
      "WHSSWBBBBBBW..",
      "WHSSWBBBBBBBW.",
      "WHSSWBBBBWBGW.",
      "WHSSWBBBBW.W..",
      "WHSSWBBBBW....",
      "WHSSWBBWBBW...",
      "WWWW.WBBWBBW..",
      ".....WBBW.WW..",
      ".....WWW......",
    ],
    [
      ".....WWWW.....",
      "....WBBBBW....",
      "....WBEEBW....",
      "WWWWWBDBBW....",
      "WHSSWDDDDWW...",
      "WHSSWBBBBBBW..",
      "WHSSWBBBBBBBW.",
      "WHSSWBBBBWBGW.",
      "WHSSWBBBBW.W..",
      "WHSSWBBBBW....",
      "WHSSWBBWBBW...",
      "WHSSWBBWBBW...",
      "WWWW..WW.WBBW.",
      "..........WWW.",
    ],
  ],

  boss: [
    [
      "..WW........WW..",
      ".WBBW.WWWW.WBBW.",
      "..WBBWBBBBWBBW..",
      "...WWBBBBBBWW...",
      "...WBBEEEEBBW...",
      ".WWWWDDDDDDWWWW.",
      "WBBBBBBBBBBBBBBW",
      "WBBWBBBOOBBBWBBW",
      "WGGWBBBOOBBBWGGW",
      "WGGWBBBBBBBBWGGW",
      ".WW.WDDDDDDW.WW.",
      "...WBBBBBBBBW...",
      "...WBBBWWBBBW...",
      "..WBBBW..WBBBW..",
      "..WBBBW...WWW...",
      "..WWWW..........",
    ],
    [
      "................",
      "..WW........WW..",
      ".WBBW.WWWW.WBBW.",
      "..WBBWBBBBWBBW..",
      "...WWBBBBBBWW...",
      "...WBBEEEEBBW...",
      ".WWWWDDDDDDWWWW.",
      "WBBBBBBBBBBBBBBW",
      "WGGWBBBOOBBBWGGW",
      "WGGWBBBBBBBBWGGW",
      ".WW.WDDDDDDW.WW.",
      "...WBBBBBBBBW...",
      "...WBBBWWBBBW...",
      "..WBBBW..WBBBW..",
      "...WWW...WBBBW..",
      "..........WWWW..",
    ],
  ],
};

function getPalette(mob, isCharging, isStunned, blink) {
  const hasArmor = (mob.armor || 0) > 0;
  return {
    W: isCharging ? (blink ? "#fde047" : "#ffffff") : (isStunned ? "#93c5fd" : "#ffffff"),
    B: isCharging ? (blink ? "#7f1d1d" : "#2a0a0a") : "#0a0a0a",
    D: isCharging ? "#991b1b" : "#27272a",
    E: isCharging ? "#fde047" : (isStunned ? "#60a5fa" : "#ff4d5e"),
    G: "#94a3b8",
    S: hasArmor ? "#22c55e" : "#3f3f46",
    H: hasArmor ? "#86efac" : "#52525b",
    O: isCharging ? (blink ? "#ffffff" : "#fde047") : (hasArmor ? "#22c55e" : "#f59e0b"),
  };
}

// 依據 mob.kind 繪製銳利像素精靈（居中對齊於 x, y, w, h）
export function drawPixelMob(ctx, mob, x, y, w, h, now) {
  const kind = mob.isBoss ? "boss" : (SPRITES[mob.kind] ? mob.kind : "rusher");
  const frames = SPRITES[kind];
  const isStunned = now < (mob.stunUntil || 0);
  const isCharging = Boolean(mob.chargeEndAt && now < mob.chargeEndAt);

  // 暈眩時定格；突擊兵步頻較快，其餘節奏沉穩
  const frameMs = kind === "rusher" ? 210 : (kind === "boss" ? 360 : 320);
  const frameIdx = isStunned ? 0 : (Math.floor(now / frameMs) % frames.length);
  const grid = frames[frameIdx];

  const rows = grid.length;
  const cols = grid[0].length;
  const px = Math.min(w / cols, h / rows);
  const drawW = px * cols;
  const drawH = px * rows;
  const ox = x + (w - drawW) / 2;
  const oy = y + (h - drawH) / 2;

  const blink = Math.floor(now / 110) % 2 === 0;
  const palette = getPalette(mob, isCharging, isStunned, blink);

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // Boss 蓄力紅黃警示光暈
  if (isCharging) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    ctx.fillStyle = blink ? "rgba(250, 204, 21, 0.24)" : "rgba(239, 68, 68, 0.28)";
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(drawW, drawH) * 0.62, 0, Math.PI * 2);
    ctx.fill();
  }

  // 逐格繪製（微量重疊 0.35px 消除縮放細縫）
  const stepW = px + 0.35;
  const stepH = px + 0.35;
  for (let r = 0; r < rows; r++) {
    const row = grid[r];
    for (let c = 0; c < cols; c++) {
      const ch = row[c];
      if (ch === ".") continue;
      const col = palette[ch];
      if (!col) continue;
      ctx.fillStyle = col;
      ctx.fillRect(ox + c * px, oy + r * px, stepW, stepH);
    }
  }

  // 閃光暈眩：頭頂雙像素星星晃動
  if (isStunned) {
    const swing = Math.sin(now / 140) * (drawW * 0.24);
    const starSz = Math.max(2.5, px * 0.9);
    const sy = oy - starSz * 1.4;
    ctx.fillStyle = "#fde047";
    ctx.fillRect(x + w / 2 + swing - starSz / 2, sy, starSz, starSz);
    ctx.fillStyle = "#93c5fd";
    ctx.fillRect(x + w / 2 - swing - starSz / 2, sy + starSz * 0.3, starSz, starSz);
  }

  ctx.restore();
}
