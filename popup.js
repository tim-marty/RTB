// popup.js - Displays weekly reading budget progress and settings

const spentText = document.getElementById("spentText");
const remainingText = document.getElementById("remainingText");
const progressFill = document.getElementById("progressFill");
const weekLabel = document.getElementById("weekLabel");
const budgetInput = document.getElementById("budgetInput");
const budgetForm = document.getElementById("budgetForm");
const saveBudgetBtn = document.getElementById("saveBudgetBtn");
const hoverToggle = document.getElementById("hoverToggle");
const siteList = document.getElementById("siteList");
const resetBtn = document.getElementById("resetBtn");

function formatDuration(totalSeconds) {
  const totalMins = Math.floor(totalSeconds / 60);
  if (totalMins < 1) {
    return `${totalSeconds}s`;
  }
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

function renderState(state) {
  const spentMinutes = state.secondsSpent / 60;
  const budgetMinutes = Math.max(1, state.budgetMinutes);
  const percent = Math.min(100, (spentMinutes / budgetMinutes) * 100);
  const diffMinutes = Math.round(budgetMinutes - spentMinutes);

  weekLabel.textContent = `Week of ${state.weekKey}`;
  spentText.textContent = formatDuration(state.secondsSpent);
  budgetInput.value = budgetMinutes;
  hoverToggle.checked = Boolean(state.hoverEnabled);

  progressFill.style.width = `${percent}%`;
  progressFill.className = "progress-fill";
  remainingText.className = "remaining-text";

  if (diffMinutes < 0) {
    remainingText.textContent = `${Math.abs(diffMinutes)}m over budget`;
    remainingText.classList.add("over");
    progressFill.classList.add("over");
  } else if (percent >= 80) {
    remainingText.textContent = `${diffMinutes}m left`;
    remainingText.classList.add("warn");
    progressFill.classList.add("warn");
  } else {
    remainingText.textContent = `${diffMinutes}m left`;
  }

  // Render top 5 sites by time spent
  const entries = Object.entries(state.sites || {})
    .filter(([, secs]) => secs > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);

  siteList.innerHTML = "";
  if (entries.length === 0) {
    const li = document.createElement("li");
    li.className = "empty";
    li.textContent = "No reading time tracked yet this week.";
    siteList.appendChild(li);
    return;
  }

  for (const [hostname, secs] of entries) {
    const li = document.createElement("li");

    const nameSpan = document.createElement("span");
    nameSpan.className = "site-name";
    nameSpan.textContent = hostname;

    const timeSpan = document.createElement("span");
    timeSpan.className = "site-time";
    timeSpan.textContent = formatDuration(secs);

    li.append(nameSpan, timeSpan);
    siteList.appendChild(li);
  }
}

function loadState() {
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (state) => {
    if (state) renderState(state);
  });
}

budgetForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const nextBudget = Math.max(5, Math.min(10080, Number(budgetInput.value) || 120));
  await chrome.storage.local.set({ budgetMinutes: nextBudget });
  saveBudgetBtn.textContent = "Saved";
  setTimeout(() => {
    saveBudgetBtn.textContent = "Save";
  }, 1000);
  loadState();
});

hoverToggle.addEventListener("change", async () => {
  await chrome.storage.local.set({ hoverEnabled: hoverToggle.checked });
});

resetBtn.addEventListener("click", async () => {
  await chrome.storage.local.set({ secondsSpent: 0, sites: {} });
  loadState();
});

loadState();
