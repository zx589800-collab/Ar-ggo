// ==========================================================
// GLOBAL AR HUNT v8.5 3D - 獎勵廣告模組 (ads.js)
// 試做期使用 15~20s 模擬全螢幕廣告（切分頁自動暫停）
// 並預留 Google AdSense H5 Games Ads (adBreak) 正式接口
// ==========================================================

// 未來通過 Google AdSense H5 Games Ads 審核後，將此開關改為 true 即可無縫切換
export const USE_GOOGLE_H5_ADS = false;
export const AD_MIN_SEC = 15;
export const AD_MAX_SEC = 20;

const MOCK_AD_CARDS = [
  {
    tag: "戰術情報 · 防爆盾",
    title: "🛡️ 面對 Boss 蓄力大招別硬扛",
    desc: "長壓左下角防爆盾可直接減傷 80%，或朝 25m 內投擲閃光彈中斷蓄力並暈眩 4 秒！",
  },
  {
    tag: "戰術情報 · 五色公園",
    title: "🔄 地區公園每 6 小時全服輪替",
    desc: "暗血紅金框為地獄級據點攻堅，通關可得 800 遊戲幣與高額積分，記得備妥地獄鑰匙！",
  },
  {
    tag: "戰術情報 · 團隊作戰",
    title: "👥 最多 6 人組隊免傷協同",
    desc: "登入大廳輸入相同隊號與密碼即可組隊，隊友槍枝與火箭免疫傷害，擊殺遊戲幣自動平分。",
  },
  {
    tag: "戰術情報 · 戰場補給",
    title: "💉 腎上腺素三型靈活切換",
    desc: "A 型放大命中框、B 型加快換彈 30%、C 型縮小子彈散射 30%，同時限 1 種生效。",
  },
];

const $ = (id) => document.getElementById(id);

let playing = false;
let activeCancelFn = null;

export function isAdPlaying() {
  return playing;
}

export function cancelActiveAd() {
  if (typeof activeCancelFn === "function") {
    activeCancelFn();
  }
}

/**
 * 播放「看廣告復活」獎勵廣告
 * @returns {Promise<{ completed: boolean, skipped?: boolean, provider: "google" | "mock", reason?: string }>}
 */
export function showRewardedReviveAd() {
  if (playing) {
    return Promise.resolve({ completed: false, provider: "mock", reason: "廣告播放中" });
  }
  if (USE_GOOGLE_H5_ADS && typeof window.adBreak === "function") {
    return runGoogleRewardedAd();
  }
  return runMockRewardedAd();
}

// ── 預留：Google AdSense H5 Games Ads (adBreak) 正式串接 ──
function runGoogleRewardedAd() {
  playing = true;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      playing = false;
      activeCancelFn = null;
      resolve(result);
    };

    try {
      window.adBreak({
        type: "reward",
        name: "revive_player",
        beforeAd: () => {},
        afterAd: () => {},
        beforeReward: (showAdFn) => {
          showAdFn();
        },
        adDismissed: () => {
          finish({ completed: false, skipped: true, provider: "google", reason: "提早關閉廣告，未完成復活" });
        },
        adViewed: () => {
          finish({ completed: true, provider: "google" });
        },
        adBreakDone: (placementInfo) => {
          if (settled) return;
          const st = placementInfo?.breakStatus || "";
          if (st === "viewed") {
            finish({ completed: true, provider: "google" });
          } else if (st === "dismissed") {
            finish({ completed: false, skipped: true, provider: "google", reason: "廣告未播完" });
          } else {
            // 無廣告填充或尚未就緒時，退回模擬倒數讓玩家仍可復活
            playing = false;
            runMockRewardedAd().then((res) => finish(res));
          }
        },
      });
    } catch (_) {
      playing = false;
      runMockRewardedAd().then((res) => finish(res));
    }
  });
}

// ── 試做期：15~20 秒模擬全螢幕獎勵廣告（切分頁自動暫停） ──
function runMockRewardedAd() {
  const overlay = $("ad-overlay");
  if (!overlay) {
    return Promise.resolve({ completed: false, provider: "mock", reason: "找不到廣告畫面容器" });
  }

  playing = true;
  const totalSec = AD_MIN_SEC + Math.floor(Math.random() * (AD_MAX_SEC - AD_MIN_SEC + 1));
  const totalMs = totalSec * 1000;
  const card = MOCK_AD_CARDS[Math.floor(Math.random() * MOCK_AD_CARDS.length)];

  const tagEl = $("ad-card-tag");
  const titleEl = $("ad-card-title");
  const descEl = $("ad-card-desc");
  const timerEl = $("ad-countdown");
  const barEl = $("ad-progress-fill");
  const pauseEl = $("ad-pause-hint");
  const skipBtn = $("btn-ad-skip");

  if (tagEl) tagEl.textContent = card.tag;
  if (titleEl) titleEl.textContent = card.title;
  if (descEl) descEl.textContent = card.desc;
  if (timerEl) timerEl.textContent = `剩餘 ${totalSec} 秒`;
  if (barEl) barEl.style.width = "0%";
  if (pauseEl) pauseEl.classList.add("hidden");
  if (skipBtn) {
    skipBtn.disabled = false;
    skipBtn.textContent = "✕ 放棄復活";
  }

  overlay.classList.remove("hidden");

  return new Promise((resolve) => {
    let elapsedMs = 0;
    let lastTick = performance.now();
    let timerId = null;
    let settled = false;

    const cleanup = () => {
      if (timerId) { clearInterval(timerId); timerId = null; }
      document.removeEventListener("visibilitychange", onVisChange);
      skipBtn?.removeEventListener("click", onSkip);
      overlay.classList.add("hidden");
      playing = false;
      activeCancelFn = null;
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onVisChange = () => {
      const hidden = document.hidden;
      if (pauseEl) pauseEl.classList.toggle("hidden", !hidden);
      if (!hidden) lastTick = performance.now();
    };

    const onSkip = () => {
      finish({ completed: false, skipped: true, provider: "mock", reason: "未看完廣告，取消復活" });
    };

    activeCancelFn = () => {
      finish({ completed: false, skipped: true, provider: "mock", reason: "廣告已中斷" });
    };

    document.addEventListener("visibilitychange", onVisChange);
    skipBtn?.addEventListener("click", onSkip);

    timerId = setInterval(() => {
      const now = performance.now();
      if (document.hidden) {
        lastTick = now;
        if (pauseEl) pauseEl.classList.remove("hidden");
        return;
      }
      if (pauseEl) pauseEl.classList.add("hidden");
      elapsedMs += Math.min(500, Math.max(0, now - lastTick));
      lastTick = now;

      const remMs = Math.max(0, totalMs - elapsedMs);
      const remSec = Math.ceil(remMs / 1000);
      const pct = Math.min(100, (elapsedMs / totalMs) * 100);

      if (timerEl) timerEl.textContent = remSec > 0 ? `剩餘 ${remSec} 秒` : "✅ 觀看完成！";
      if (barEl) barEl.style.width = `${pct.toFixed(1)}%`;

      if (elapsedMs >= totalMs) {
        if (skipBtn) skipBtn.disabled = true;
        clearInterval(timerId);
        timerId = null;
        setTimeout(() => finish({ completed: true, provider: "mock" }), 350);
      }
    }, 150);
  });
}
