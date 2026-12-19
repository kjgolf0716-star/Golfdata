let allPlayers = [];
let allClasses = [];
let clubGamified = null;

async function loadAll() {
  const [pRes, cRes, clubRes] = await Promise.all([
    fetch("/api/players"),
    fetch("/api/classes"),
    fetch("/api/clubs").catch(() => null),
  ]);
  allPlayers = await pRes.json();
  allClasses = await cRes.json();
  if (clubRes && clubRes.ok) {
    try {
      clubGamified = (await clubRes.json()).gamified;
    } catch (e) {
      clubGamified = null;
    }
  }
  renderClassFilter();
  renderSchedule();
  renderHallOfFame();
  renderPlayers();
}

// Basic-tracking clubs (e.g. Sembawang) skip levels, streaks and the Hall of Fame.
function isBasicClub() {
  if (clubGamified === false) return true;
  if (clubGamified === true) return false;
  return allPlayers.length > 0 && allPlayers[0].gamified === false;
}

function formatLastSession(dateStr) {
  if (!dateStr) return "No sessions yet";
  const d = new Date(dateStr + "T00:00:00");
  if (isNaN(d)) return `Last session ${escapeHtml(dateStr)}`;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const days = Math.round((today - d) / 86400000);
  const label = d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  if (days <= 0) return "Last session today";
  if (days === 1) return "Last session yesterday";
  if (days < 7) return `Last session ${days} days ago`;
  return `Last session ${label}`;
}

function basicCardHtml(p) {
  const chips = [];
  if (p.category) chips.push(`<span class="basic-chip">${escapeHtml(p.category)}</span>`);
  if (p.session_count) chips.push(`<span class="basic-chip basic-chip-muted">${p.session_count} session${p.session_count === 1 ? "" : "s"}</span>`);
  return `
    <a class="player-card" href="/players/${p.id}">
      <div class="name">${escapeHtml(p.name)}</div>
      ${chips.length ? `<div class="basic-chips">${chips.join("")}</div>` : ""}
      <div class="meta">${formatLastSession(p.last_entry_date)}</div>
      ${p.notes ? `<div class="meta basic-notes">${escapeHtml(truncate(p.notes, 60))}</div>` : ""}
    </a>`;
}

// Sembawang list: grouped by class (in the coach's class order), "No Class" last.
function renderBasicPlayers(base, filtered, query) {
  const container = document.getElementById("playerList");
  if (query && filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No results found.</div>`;
    return;
  }
  const byName = (a, b) => a.name.localeCompare(b.name);
  const block = (title, group) => `
    <div class="category-block">
      <div class="category-title">${escapeHtml(title)} <span class="category-count">${group.length}</span></div>
      <div class="player-grid">${[...group].sort(byName).map(basicCardHtml).join("")}</div>
    </div>`;

  const classIds = new Set(allClasses.map((c) => c.id));
  const groups = allClasses
    .map((c) => [c.name, filtered.filter((p) => p.class_id === c.id)])
    .filter(([, g]) => g.length > 0);
  const unassigned = filtered.filter((p) => p.class_id == null || !classIds.has(p.class_id));
  if (unassigned.length > 0) {
    groups.push([groups.length > 0 ? "No Class" : "Players", unassigned]);
  }
  container.innerHTML = groups.map(([title, g]) => block(title, g)).join("");
}

function renderClassFilter() {
  const select = document.getElementById("classFilterSelect");
  const prevValue = select.value || "all";
  select.innerHTML =
    `<option value="all">All Classes</option>` +
    `<option value="none">No Class</option>` +
    allClasses.map((c) => `<option value="${c.id}">${escapeHtml(c.name)}</option>`).join("");
  const stillExists = [...select.options].some((o) => o.value === prevValue);
  select.value = stillExists ? prevValue : "all";
}

function renderHallOfFame() {
  const container = document.getElementById("hallOfFame");
  if (isBasicClub()) {
    container.innerHTML = "";
    return;
  }
  const top = [...allPlayers]
    .filter((p) => p.xp > 0)
    .sort((a, b) => b.xp - a.xp)
    .slice(0, 5);

  if (top.length === 0) {
    container.innerHTML = "";
    return;
  }

  const medals = ["\u{1F947}", "\u{1F948}", "\u{1F949}"];
  container.innerHTML = `
    <div class="hof-block">
      <div class="hof-title">\u{1F3C6} Hall of Fame</div>
      <div class="hof-list">
        ${top
          .map(
            (p, i) => `
          <a class="hof-card" href="/players/${p.id}">
            <span class="hof-rank">${medals[i] || `#${i + 1}`}</span>
            <span class="hof-name">${escapeHtml(p.name)}</span>
            ${levelChipHtml(p, "sm")}
            ${p.current_week_streak > 0 ? `<span class="hof-streak">\u{1F525}${p.current_week_streak}</span>` : ""}
          </a>`
          )
          .join("")}
      </div>
    </div>`;
}

function renderPlayers() {
  const container = document.getElementById("playerList");
  const query = document.getElementById("searchInput").value.trim().toLowerCase();
  const classFilter = document.getElementById("classFilterSelect").value || "all";

  let base = allPlayers;
  if (classFilter === "none") base = base.filter((p) => p.class_id == null);
  else if (classFilter !== "all") base = base.filter((p) => String(p.class_id) === classFilter);

  const filtered = base.filter((p) => p.name.toLowerCase().includes(query));

  if (allPlayers.length === 0) {
    container.innerHTML = `<div class="empty-state">No players yet. Click 'Add Player' to get started.</div>`;
    return;
  }
  if (base.length === 0) {
    container.innerHTML = `<div class="empty-state">No players in this class yet.</div>`;
    return;
  }
  if (query && filtered.length === 0) {
    container.innerHTML = `<div class="empty-state">No results found.</div>`;
    return;
  }

  if (isBasicClub()) {
    renderBasicPlayers(base, filtered, query);
    return;
  }

  const groups = {};
  for (const p of filtered) {
    const idx = p.level_index ?? 0;
    if (!groups[idx]) groups[idx] = [];
    groups[idx].push(p);
  }

  // Always show every level category, in level order, even when empty -
  // unless the coach is actively searching, in which case only show
  // categories with a match.
  const levelIndexes = LEVELS.map((_, i) => i).filter(
    (idx) => !query || (groups[idx] && groups[idx].length > 0)
  );

  container.innerHTML = levelIndexes
    .map((idx) => {
      const group = groups[idx] || [];
      const [levelName, levelIcon] = LEVELS[idx] ?? ["Unknown", "\u{2753}"];
      const cards = group
        .sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name))
        .map(
          (p) => `
        <a class="player-card" href="/players/${p.id}">
          <div class="name">${escapeHtml(p.name)}
            ${
              p.quest_progress_pct !== null && p.quest_progress_pct !== undefined
                ? `<span class="name-tooltip">\u{1F3AF} Quest progress: ${p.quest_progress_pct}%</span>`
                : ""
            }
          </div>
          <div class="card-gamify">
            ${streakChipHtml(p)}
          </div>
          <div class="meta">${p.notes ? escapeHtml(truncate(p.notes, 40)) : "View training log &rarr;"}</div>
        </a>`
        )
        .join("");
      return `
        <div class="category-block">
          <div class="category-title">${levelIcon} ${escapeHtml(levelName)} <span class="category-count">${group.length}</span></div>
          ${
            group.length > 0
              ? `<div class="player-grid">${cards}</div>`
              : `<div class="category-empty">No players at this level yet.</div>`
          }
        </div>`;
    })
    .join("");
}

function truncate(s, n) {
  return s.length > n ? s.slice(0, n) + "…" : s;
}

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

// Modal handling
const modal = document.getElementById("playerModal");
document.getElementById("addPlayerBtn").addEventListener("click", () => {
  document.getElementById("playerNameInput").value = "";
  document.getElementById("playerCategoryInput").value = "";
  document.getElementById("playerNotesInput").value = "";
  const levelSelect = document.getElementById("playerLevelSelect");
  levelSelect.innerHTML = levelSelectOptionsHtml("");
  // Basic-tracking clubs (e.g. Sembawang) have no levels.
  const hideLevel = isBasicClub();
  levelSelect.classList.toggle("hidden", hideLevel);
  levelSelect.previousElementSibling.classList.toggle("hidden", hideLevel);
  document.getElementById("playerClassSelect").innerHTML = classSelectOptionsHtml(allClasses, null);
  modal.classList.remove("hidden");
  document.getElementById("playerNameInput").focus();
});
document.getElementById("cancelPlayerBtn").addEventListener("click", () => {
  modal.classList.add("hidden");
});
modal.addEventListener("click", (e) => {
  if (e.target === modal) modal.classList.add("hidden");
});

document.getElementById("savePlayerBtn").addEventListener("click", async () => {
  const name = document.getElementById("playerNameInput").value.trim();
  if (!name) {
    noticeDialog("Please enter a name.");
    return;
  }
  const category = document.getElementById("playerCategoryInput").value.trim();
  const notes = document.getElementById("playerNotesInput").value.trim();
  const levelValue = document.getElementById("playerLevelSelect").value;
  const level_override = levelValue === "" || isBasicClub() ? null : Number(levelValue);
  const classValue = document.getElementById("playerClassSelect").value;
  const class_id = classValue === "" ? null : Number(classValue);
  const res = await fetch("/api/players", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, category, notes, level_override, class_id }),
  });
  const data = await res.json();
  modal.classList.add("hidden");
  window.location.href = `/players/${data.id}`;
});

document.getElementById("searchInput").addEventListener("input", renderPlayers);
document.getElementById("classFilterSelect").addEventListener("change", renderPlayers);

// ---------- Weekly class timetable ----------
const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const DAY_FULL = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function todayDayIndex() {
  return (new Date().getDay() + 6) % 7; // Mon=0 .. Sun=6
}

function classTimeText(c) {
  if (!c.start_time) return "Time not set";
  return c.end_time ? `${c.start_time}–${c.end_time}` : c.start_time;
}

function renderSchedule() {
  const container = document.getElementById("classSchedule");
  const counts = {};
  for (const p of allPlayers) if (p.class_id != null) counts[p.class_id] = (counts[p.class_id] || 0) + 1;

  const today = todayDayIndex();
  const card = (c) => {
    const n = counts[c.id] || 0;
    return `
      <div class="schedule-card${c.day_of_week === today ? " is-today" : ""}">
        <div class="schedule-time">${escapeHtml(classTimeText(c))}</div>
        ${c.custom_name ? `<div class="schedule-name">${escapeHtml(c.custom_name)}</div>` : ""}
        <div class="schedule-count">${n} player${n === 1 ? "" : "s"}</div>
        <div class="schedule-actions">
          <a class="btn btn-primary btn-icon" href="/classes/${c.id}">📝 Enter records</a>
          <button class="btn-secondary btn-icon" data-roster="${c.id}">👥 Players</button>
        </div>
      </div>`;
  };

  const days = [];
  for (let d = 0; d < 7; d++) {
    const list = allClasses.filter((c) => c.day_of_week === d);
    if (list.length) days.push([DAY_FULL[d] + (d === today ? " · Today" : ""), list, d === today]);
  }
  const unscheduled = allClasses.filter((c) => c.day_of_week == null);
  if (unscheduled.length) days.push(["No day set", unscheduled, false]);

  container.innerHTML = `
    <div class="schedule-block">
      <div class="schedule-head">
        <div class="hof-title">📅 Weekly Classes</div>
        <button class="btn-secondary btn-icon" id="newClassBtn">+ New Class</button>
      </div>
      ${
        days.length === 0
          ? `<div class="schedule-empty">Make a class for each day and time (e.g. Saturday 09:00), tick its players, then enter the whole class's results on one screen.</div>`
          : days
              .map(
                ([label, list, isToday]) => `
        <div class="schedule-day${isToday ? " is-today" : ""}">
          <div class="schedule-day-name">${escapeHtml(label)}</div>
          <div class="schedule-cards">${list.map(card).join("")}</div>
        </div>`
              )
              .join("")
      }
    </div>`;

  document.getElementById("newClassBtn").addEventListener("click", async () => {
    await addClass();
    openClassManager();
  });
  container.querySelectorAll("[data-roster]").forEach((btn) => {
    btn.addEventListener("click", () => openRoster(Number(btn.dataset.roster)));
  });
}

// ---------- Class roster (who is in a class) ----------
const rosterModal = document.getElementById("rosterModal");
let rosterClassId = null;
let rosterSelected = new Set();

function openRoster(classId) {
  rosterClassId = classId;
  const c = allClasses.find((x) => x.id === classId);
  document.getElementById("rosterTitle").textContent = c ? c.name : "Players";
  rosterSelected = new Set(allPlayers.filter((p) => p.class_id === classId).map((p) => p.id));
  document.getElementById("rosterSearch").value = "";
  renderRoster();
  rosterModal.classList.remove("hidden");
}

function renderRoster() {
  const q = document.getElementById("rosterSearch").value.trim().toLowerCase();
  const classNames = Object.fromEntries(allClasses.map((c) => [c.id, c.name]));
  const list = [...allPlayers]
    .filter((p) => p.name.toLowerCase().includes(q))
    .sort((a, b) => a.name.localeCompare(b.name));
  document.getElementById("rosterList").innerHTML =
    list
      .map((p) => {
        const other = p.class_id != null && p.class_id !== rosterClassId && classNames[p.class_id];
        return `
      <label class="roster-row">
        <input type="checkbox" data-roster-player="${p.id}" ${rosterSelected.has(p.id) ? "checked" : ""} />
        <span class="roster-name">${escapeHtml(p.name)}</span>
        ${other ? `<span class="roster-other">${escapeHtml(other)}</span>` : ""}
      </label>`;
      })
      .join("") || `<div class="category-empty">No players found.</div>`;
  document.querySelectorAll("[data-roster-player]").forEach((cb) => {
    cb.addEventListener("change", () => {
      const id = Number(cb.dataset.rosterPlayer);
      if (cb.checked) rosterSelected.add(id);
      else rosterSelected.delete(id);
      updateRosterCount();
    });
  });
  updateRosterCount();
}

function updateRosterCount() {
  document.getElementById("rosterCount").textContent = `${rosterSelected.size} selected`;
}

document.getElementById("rosterSearch").addEventListener("input", renderRoster);
document.getElementById("cancelRosterBtn").addEventListener("click", () => rosterModal.classList.add("hidden"));
rosterModal.addEventListener("click", (e) => {
  if (e.target === rosterModal) rosterModal.classList.add("hidden");
});
document.getElementById("saveRosterBtn").addEventListener("click", async () => {
  const res = await fetch(`/api/classes/${rosterClassId}/players`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ player_ids: [...rosterSelected] }),
  });
  if (!res.ok) {
    noticeDialog("Couldn't save the class players. Please try again.");
    return;
  }
  rosterModal.classList.add("hidden");
  await loadAll();
});

// ---------- Class manager ----------
const classModal = document.getElementById("classModal");
function openClassManager() {
  renderClassManager();
  classModal.classList.remove("hidden");
}
document.getElementById("manageClassesBtn").addEventListener("click", openClassManager);
async function closeClassManager() {
  classModal.classList.add("hidden");
  await loadAll();
}
document.getElementById("closeClassModalBtn").addEventListener("click", closeClassManager);
classModal.addEventListener("click", (e) => {
  if (e.target === classModal) closeClassManager();
});

function renderClassManager() {
  const list = document.getElementById("classManagerList");
  if (allClasses.length === 0) {
    list.innerHTML = `<div class="category-empty">No classes yet. Tap "+ Add Class".</div>`;
    return;
  }
  list.innerHTML = allClasses
    .map(
      (c) => `
    <div class="class-manager-row class-schedule-row" data-id="${c.id}">
      <select class="class-day-input" aria-label="Day">
        <option value="">Day…</option>
        ${DAY_NAMES.map((d, i) => `<option value="${i}" ${c.day_of_week === i ? "selected" : ""}>${d}</option>`).join("")}
      </select>
      <input type="time" class="class-start-input" value="${escapeHtml(c.start_time || "")}" aria-label="Start time" />
      <span class="class-time-sep">–</span>
      <input type="time" class="class-end-input" value="${escapeHtml(c.end_time || "")}" aria-label="End time" />
      <input type="text" class="class-name-input" value="${escapeHtml(c.custom_name || "")}" placeholder="Name (optional)" />
      <button class="btn-icon btn-danger" data-class-delete="${c.id}">Delete</button>
    </div>`
    )
    .join("");

  list.querySelectorAll(".class-manager-row").forEach((row) => {
    const id = Number(row.dataset.id);
    const save = async () => {
      const dayValue = row.querySelector(".class-day-input").value;
      const body = {
        name: row.querySelector(".class-name-input").value.trim(),
        day_of_week: dayValue === "" ? null : Number(dayValue),
        start_time: row.querySelector(".class-start-input").value,
        end_time: row.querySelector(".class-end-input").value,
      };
      const res = await fetch(`/api/classes/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) return;
      const c = allClasses.find((x) => x.id === id);
      if (c) Object.assign(c, body, { custom_name: body.name });
    };
    row.querySelectorAll("select, input").forEach((el) => el.addEventListener("change", save));
  });

  list.querySelectorAll("[data-class-delete]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const id = Number(btn.dataset.classDelete);
      const c = allClasses.find((x) => x.id === id);
      if (!(await confirmDialog(`Delete the class '${c ? c.name : ""}'? Players in it will become unassigned. Their results stay.`, { confirmLabel: "Delete", danger: true }))) return;
      await fetch(`/api/classes/${id}`, { method: "DELETE" });
      allClasses = allClasses.filter((x) => x.id !== id);
      renderClassManager();
    });
  });
}

async function addClass() {
  const day = todayDayIndex();
  const res = await fetch("/api/classes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "", day_of_week: day, start_time: "", end_time: "" }),
  });
  const data = await res.json();
  allClasses.push({ id: data.id, name: DAY_NAMES[day], custom_name: "", day_of_week: day, start_time: "", end_time: "" });
}

document.getElementById("addClassBtn").addEventListener("click", async () => {
  await addClass();
  renderClassManager();
  const rows = document.querySelectorAll(".class-schedule-row");
  const last = rows[rows.length - 1];
  if (last) last.querySelector(".class-start-input").focus();
});

loadAll();
