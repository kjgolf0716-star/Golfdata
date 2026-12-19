// One screen for a whole class: rows are the class's players, columns are
// drills, and Save all writes every changed box for the chosen date at once.
const classId = Number(location.pathname.split("/").filter(Boolean).pop());
let cls = null;
let players = [];
let drills = [];
let saved = {}; // "playerId:drillId" -> value as stored for the chosen date
let dirty = false;

function localDateStr(d) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// The class's most recent session day: today if it's class day, otherwise
// the last time that weekday came round.
function defaultDate() {
  const d = new Date();
  if (cls && cls.day_of_week != null) {
    const today = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - ((today - cls.day_of_week + 7) % 7));
  }
  return localDateStr(d);
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str == null ? "" : String(str);
  return div.innerHTML;
}

async function init() {
  const [cRes, pRes, dRes] = await Promise.all([
    fetch(`/api/classes/${classId}`),
    fetch("/api/players"),
    fetch("/api/drills"),
  ]);
  if (!cRes.ok) {
    document.getElementById("sessionBody").innerHTML =
      `<div class="empty-state">This class doesn't exist any more. <a href="/">Back to players</a></div>`;
    return;
  }
  cls = await cRes.json();
  players = (await pRes.json())
    .filter((p) => p.class_id === classId)
    .sort((a, b) => a.name.localeCompare(b.name));
  drills = await dRes.json();
  document.getElementById("classTitle").textContent = cls.name;
  document.title = `${cls.name} · Class Records`;
  document.getElementById("sessionDate").value = defaultDate();
  await loadDate();
}

async function loadDate() {
  const date = document.getElementById("sessionDate").value;
  saved = {};
  if (date && players.length) {
    const res = await fetch(`/api/classes/${classId}/entries?entry_date=${encodeURIComponent(date)}`);
    for (const e of await res.json()) saved[`${e.player_id}:${e.drill_id}`] = e.value;
  }
  setDirty(false);
  render();
}

function visibleDrills() {
  const showRegular = document.getElementById("showRegularToggle").checked;
  // A regular drill someone already has a result for on this date stays visible.
  const used = new Set(Object.keys(saved).map((k) => Number(k.split(":")[1])));
  return drills.filter((d) => d.is_default !== false || showRegular || used.has(d.id));
}

function render() {
  const body = document.getElementById("sessionBody");
  if (players.length === 0) {
    body.innerHTML = `<div class="empty-state">No players in this class yet.<br />Go back to the player list and tap <b>👥 Players</b> on this class to add them.</div>`;
    return;
  }
  const cols = visibleDrills();
  if (cols.length === 0) {
    body.innerHTML = `<div class="empty-state">No drills yet. Add some on the Drills page.</div>`;
    return;
  }
  body.innerHTML = `
    <div class="session-table-wrap">
      <table class="session-table">
        <thead>
          <tr>
            <th class="session-name-col">Player</th>
            ${cols
              .map(
                (d) => `<th title="${escapeHtml(d.description || "")}">
                  <div class="session-drill-name">${escapeHtml(d.name)}</div>
                  ${d.description ? `<div class="session-drill-desc">${escapeHtml(d.description)}</div>` : ""}
                </th>`
              )
              .join("")}
          </tr>
        </thead>
        <tbody>
          ${players
            .map(
              (p, row) => `
            <tr>
              <th class="session-name-col"><a href="/players/${p.id}">${escapeHtml(p.name)}</a></th>
              ${cols
                .map(
                  (d, col) => `<td><input type="text" class="session-input" data-p="${p.id}" data-d="${d.id}"
                    data-row="${row}" data-col="${col}" value="${escapeHtml(saved[`${p.id}:${d.id}`] || "")}"
                    autocomplete="off" aria-label="${escapeHtml(p.name)} – ${escapeHtml(d.name)}" /></td>`
                )
                .join("")}
            </tr>`
            )
            .join("")}
        </tbody>
      </table>
    </div>`;

  body.querySelectorAll(".session-input").forEach((input) => {
    input.addEventListener("input", () => {
      const changed = input.value.trim() !== (saved[`${input.dataset.p}:${input.dataset.d}`] || "");
      input.classList.toggle("is-changed", changed);
      setDirty(changedEntries().length > 0);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      const next = body.querySelector(
        `.session-input[data-row="${Number(input.dataset.row) + (e.shiftKey ? -1 : 1)}"][data-col="${input.dataset.col}"]`
      );
      if (next) next.focus();
      else document.getElementById("saveSessionBtn").focus();
    });
  });
}

function changedEntries() {
  return [...document.querySelectorAll(".session-input")]
    .filter((i) => i.value.trim() !== (saved[`${i.dataset.p}:${i.dataset.d}`] || ""))
    .map((i) => ({ player_id: Number(i.dataset.p), drill_id: Number(i.dataset.d), value: i.value.trim() }));
}

function setDirty(value, message) {
  dirty = value;
  document.getElementById("saveSessionBtn").disabled = !value;
  const n = value ? changedEntries().length : 0;
  document.getElementById("sessionStatus").textContent =
    message || (value ? `${n} unsaved change${n === 1 ? "" : "s"}` : "");
}

document.getElementById("saveSessionBtn").addEventListener("click", async () => {
  const entries = changedEntries();
  if (!entries.length) return;
  const btn = document.getElementById("saveSessionBtn");
  btn.disabled = true;
  btn.textContent = "Saving…";
  const entry_date = document.getElementById("sessionDate").value;
  const res = await fetch(`/api/classes/${classId}/session`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ entry_date, entries }),
  });
  btn.textContent = "Save all";
  if (!res.ok) {
    btn.disabled = false;
    noticeDialog("Couldn't save. Check your connection and try again.");
    return;
  }
  for (const e of entries) {
    const key = `${e.player_id}:${e.drill_id}`;
    if (e.value) saved[key] = e.value;
    else delete saved[key];
  }
  document.querySelectorAll(".session-input.is-changed").forEach((i) => i.classList.remove("is-changed"));
  setDirty(false, `✓ Saved ${entries.length} result${entries.length === 1 ? "" : "s"}`);
});

let lastDate = null;
document.getElementById("sessionDate").addEventListener("focus", (e) => (lastDate = e.target.value));
document.getElementById("sessionDate").addEventListener("change", async (e) => {
  if (dirty && !(await confirmDialog("You have unsaved results. Switch date and drop them?", { confirmLabel: "Switch date", danger: true }))) {
    e.target.value = lastDate || e.target.value;
    return;
  }
  lastDate = e.target.value;
  await loadDate();
});
document.getElementById("showRegularToggle").addEventListener("change", () => {
  // Keep what's been typed: re-render, then put the unsaved values back.
  const pending = changedEntries();
  render();
  for (const e of pending) {
    const input = document.querySelector(`.session-input[data-p="${e.player_id}"][data-d="${e.drill_id}"]`);
    if (input) {
      input.value = e.value;
      input.classList.add("is-changed");
    }
  }
  setDirty(changedEntries().length > 0);
});
window.addEventListener("beforeunload", (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
});

init();
