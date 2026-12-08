// content.js - Runs on web pages
// Responsibilities:
// 1. Show a floating read-time badge when hovering over links.
// 2. Track active reading time on the current page and report it to background.js.

(() => {
  // Avoid running inside small iframes
  if (window.top !== window.self) return;

  const HOVER_DELAY_MS = 220;
  const IDLE_TIMEOUT_MS = 45_000; // Pause timer if no interaction for 45s
  const FLUSH_INTERVAL_MS = 15_000;

  let hoverEnabled = true;
  let hoverTimer = null;
  let activeLink = null;
  let lastMouse = { x: 0, y: 0 };

  // Load initial hover setting and keep it synced with popup changes
  chrome.storage.local.get({ hoverEnabled: true }, (data) => {
    hoverEnabled = Boolean(data.hoverEnabled);
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.hoverEnabled) {
      hoverEnabled = Boolean(changes.hoverEnabled.newValue);
      if (!hoverEnabled) hideTooltip();
    }
  });

  // --- 1. Floating Tooltip (isolated in Shadow DOM so site CSS won't break it) ---
  const host = document.createElement("div");
  host.id = "rtb-tooltip-host";
  host.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;";

  const shadow = host.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      .pill {
        position: fixed;
        display: none;
        align-items: center;
        gap: 6px;
        padding: 5px 10px;
        border-radius: 999px;
        background: #18181b;
        color: #fafafa;
        font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.25);
        border: 1px solid rgba(255, 255, 255, 0.12);
        white-space: nowrap;
        pointer-events: none;
      }
      .pill.visible { display: inline-flex; }
      .dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #22c55e;
        flex-shrink: 0;
      }
      .pill.loading .dot { background: #a1a1aa; }
      .pill.over-budget .dot { background: #f59e0b; }
      .pill.over-budget { border-color: rgba(245, 158, 11, 0.45); }
    </style>
    <div class="pill" id="pill">
      <span class="dot"></span>
      <span id="label"></span>
    </div>
  `;

  const pill = shadow.getElementById("pill");
  const label = shadow.getElementById("label");

  function ensureHostAttached() {
    if (!host.isConnected && document.documentElement) {
      document.documentElement.appendChild(host);
    }
  }

  function positionTooltip(x, y) {
    const offset = 14;
    const rect = pill.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 8;
    const maxY = window.innerHeight - rect.height - 8;

    const left = Math.max(8, Math.min(x + offset, maxX));
    const top = Math.max(8, Math.min(y + offset, maxY));

    pill.style.left = `${left}px`;
    pill.style.top = `${top}px`;
  }

  function showTooltip(text, statusClass = "") {
    ensureHostAttached();
    pill.className = `pill visible ${statusClass}`.trim();
    label.textContent = text;
    positionTooltip(lastMouse.x, lastMouse.y);
  }

  function hideTooltip() {
    pill.className = "pill";
  }

  function isTrackableLink(anchor) {
    if (!anchor) return false;
    const rawHref = anchor.getAttribute("href");
    if (!rawHref || rawHref.startsWith("#")) return false;

    try {
      const url = new URL(anchor.href);
      if (url.protocol !== "http:" && url.protocol !== "https:") return false;
      // Skip links pointing to the exact same page (ignoring #hash)
      const current = new URL(window.location.href);
      if (url.origin === current.origin && url.pathname === current.pathname && url.search === current.search) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  document.addEventListener("mousemove", (event) => {
    lastMouse = { x: event.clientX, y: event.clientY };
    if (pill.classList.contains("visible")) {
      positionTooltip(lastMouse.x, lastMouse.y);
    }
  }, { passive: true });

  document.addEventListener("mouseover", (event) => {
    if (!hoverEnabled) return;
    const anchor = event.target.closest?.("a[href]");
    if (!isTrackableLink(anchor) || anchor === activeLink) return;

    activeLink = anchor;
    clearTimeout(hoverTimer);

    hoverTimer = setTimeout(() => {
      if (activeLink !== anchor) return;
      const targetUrl = anchor.href;
      showTooltip("Estimating read time...", "loading");

      chrome.runtime.sendMessage({ type: "ESTIMATE_LINK", url: targetUrl }, (res) => {
        if (chrome.runtime.lastError || activeLink !== anchor) return;
        if (!res || res.error || !res.hoverEnabled) {
          hideTooltip();
          return;
        }

        const unit = res.minutes === 1 ? "min" : "mins";
        if (res.minutes > res.remainingMinutes) {
          showTooltip(`~${res.minutes} ${unit} read · over budget`, "over-budget");
        } else {
          showTooltip(`~${res.minutes} ${unit} read`);
        }
      });
    }, HOVER_DELAY_MS);
  });

  document.addEventListener("mouseout", (event) => {
    if (!activeLink) return;
    const nextTarget = event.relatedTarget;
    if (nextTarget && activeLink.contains(nextTarget)) return;

    activeLink = null;
    clearTimeout(hoverTimer);
    hideTooltip();
  });

  // --- 2. Active Reading Time Tracker ---
  let lastActivityTime = Date.now();
  let accumulatedSeconds = 0;

  function markActive() {
    lastActivityTime = Date.now();
  }

  for (const evt of ["scroll", "mousemove", "keydown", "click", "touchstart"]) {
    window.addEventListener(evt, markActive, { passive: true });
  }

  // Count 1 second per tick if tab is visible and user was recently active
  setInterval(() => {
    const isVisible = document.visibilityState === "visible";
    const isRecentlyActive = Date.now() - lastActivityTime < IDLE_TIMEOUT_MS;
    if (isVisible && isRecentlyActive) {
      accumulatedSeconds += 1;
    }
  }, 1000);

  function flushReadingTime() {
    if (accumulatedSeconds <= 0) return;
    const seconds = accumulatedSeconds;
    accumulatedSeconds = 0;

    try {
      chrome.runtime.sendMessage({
        type: "ADD_READING_TIME",
        seconds,
        hostname: window.location.hostname.replace(/^www\./, "")
      });
    } catch {
      // Extension context may be invalidated after an extension reload
    }
  }

  setInterval(flushReadingTime, FLUSH_INTERVAL_MS);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      flushReadingTime();
    } else {
      markActive();
    }
  });

  window.addEventListener("pagehide", flushReadingTime);
})();
