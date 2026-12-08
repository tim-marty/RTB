// background.js - Service worker for Reading Time Budget
// Responsibilities:
// 1. Fetch hovered link URLs and estimate reading time (bypasses page CORS).
// 2. Store and update weekly reading time in chrome.storage.local.

const WORDS_PER_MINUTE = 200;
const DEFAULT_BUDGET_MINUTES = 120; // 2 hours per week
const FETCH_TIMEOUT_MS = 5000;
const MAX_HTML_BYTES = 512 * 1024; // Read at most 512 KB per link preview

// In-memory cache so hovering the same link again is instant
// Maps normalized URL -> { minutes: number, words: number } | { error: true }
const estimateCache = new Map();

// Serialize storage writes so multiple open tabs never overwrite each other
let storageQueue = Promise.resolve();
function enqueueStorageTask(task) {
  storageQueue = storageQueue.then(task).catch((err) => {
    console.error("Storage task failed:", err);
  });
  return storageQueue;
}

// Returns "YYYY-MM-DD" for the Monday of the current local week
function getCurrentWeekKey() {
  const now = new Date();
  const day = now.getDay(); // 0 = Sunday, 1 = Monday, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMonday);
  const yyyy = monday.getFullYear();
  const mm = String(monday.getMonth() + 1).padStart(2, "0");
  const dd = String(monday.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

async function getState() {
  const weekKey = getCurrentWeekKey();
  const data = await chrome.storage.local.get({
    weekKey,
    secondsSpent: 0,
    budgetMinutes: DEFAULT_BUDGET_MINUTES,
    hoverEnabled: true,
    sites: {} // { hostname: secondsSpent }
  });

  // Reset weekly counters automatically when a new week starts
  if (data.weekKey !== weekKey) {
    const resetState = {
      weekKey,
      secondsSpent: 0,
      budgetMinutes: data.budgetMinutes,
      hoverEnabled: data.hoverEnabled,
      sites: {}
    };
    await chrome.storage.local.set(resetState);
    return resetState;
  }

  return data;
}

// Extract readable text from raw HTML without needing DOMParser
function extractReadableText(html) {
  // Prefer <article> or <main> content if present so navbars/footers don't skew word count
  const articleMatch = html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let snippet = articleMatch?.[1] || mainMatch?.[1] || bodyMatch?.[1] || html;

  // Strip non-content blocks
  snippet = snippet
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");

  // Strip remaining HTML tags and normalize whitespace
  const plainText = snippet
    .replace(/<[^>]+>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  return plainText;
}

async function estimateUrlReadTime(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { error: true };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: true };
  }

  // Strip hash so different anchors on the same page share a cache entry
  parsed.hash = "";
  const cacheKey = parsed.toString();

  if (estimateCache.has(cacheKey)) {
    return estimateCache.get(cacheKey);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(cacheKey, {
      method: "GET",
      signal: controller.signal,
      credentials: "omit",
      redirect: "follow"
    });

    if (!response.ok) {
      const fail = { error: true };
      estimateCache.set(cacheKey, fail);
      return fail;
    }

    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      const fail = { error: true };
      estimateCache.set(cacheKey, fail);
      return fail;
    }

    // Read only up to MAX_HTML_BYTES so huge pages stay fast
    const reader = response.body?.getReader();
    let html = "";
    if (reader) {
      const decoder = new TextDecoder();
      let bytesRead = 0;
      while (bytesRead < MAX_HTML_BYTES) {
        const { value, done } = await reader.read();
        if (done) break;
        bytesRead += value.byteLength;
        html += decoder.decode(value, { stream: true });
      }
      controller.abort(); // Stop downloading once we have enough HTML
    } else {
      html = (await response.text()).slice(0, MAX_HTML_BYTES);
    }

    const text = extractReadableText(html);
    const words = text ? text.split(" ").filter(Boolean).length : 0;
    const minutes = Math.max(1, Math.round(words / WORDS_PER_MINUTE));

    const result = { minutes, words };
    estimateCache.set(cacheKey, result);
    return result;
  } catch {
    const fail = { error: true };
    estimateCache.set(cacheKey, fail);
    return fail;
  } finally {
    clearTimeout(timeoutId);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message.type === "ESTIMATE_LINK") {
    Promise.all([estimateUrlReadTime(message.url), getState()])
      .then(([estimate, state]) => {
        const remainingMinutes = Math.max(
          0,
          Math.round(state.budgetMinutes - state.secondsSpent / 60)
        );
        sendResponse({
          ...estimate,
          remainingMinutes,
          hoverEnabled: state.hoverEnabled
        });
      })
      .catch(() => sendResponse({ error: true }));
    return true; // Keep message channel open for async response
  }

  if (message.type === "ADD_READING_TIME") {
    const secondsToAdd = Math.min(Math.max(0, Math.round(message.seconds || 0)), 120);
    if (secondsToAdd <= 0) {
      sendResponse({ ok: true });
      return false;
    }

    enqueueStorageTask(async () => {
      const state = await getState();
      const nextSeconds = state.secondsSpent + secondsToAdd;
      const sites = { ...state.sites };

      if (message.hostname) {
        sites[message.hostname] = (sites[message.hostname] || 0) + secondsToAdd;
      }

      await chrome.storage.local.set({
        weekKey: state.weekKey,
        secondsSpent: nextSeconds,
        sites
      });
    }).then(() => sendResponse({ ok: true }));

    return true;
  }

  if (message.type === "GET_STATE") {
    getState().then(sendResponse);
    return true;
  }
});
