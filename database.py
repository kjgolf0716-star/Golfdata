import os
import re
from pathlib import Path


def slugify_name(name):
    """"Alex Li" -> "Alex_Li" - readable login codes juniors can remember."""
    base = "_".join(name.strip().split())
    base = re.sub(r"[^A-Za-z0-9_]", "", base)
    return base or "Player"


def generate_access_code(name, existing_codes_lower):
    """existing_codes_lower: a set of already-used codes, lowercased."""
    base = slugify_name(name)
    if base.lower() not in existing_codes_lower:
        return base
    i = 2
    while f"{base}{i}".lower() in existing_codes_lower:
        i += 1
    return f"{base}{i}"


TURSO_URL = os.environ.get("TURSO_DATABASE_URL")
TURSO_TOKEN = os.environ.get("TURSO_AUTH_TOKEN")

if TURSO_URL:
    import libsql as _dbapi

    def _raw_connect():
        conn = _dbapi.connect(database=TURSO_URL, auth_token=TURSO_TOKEN)
        conn.execute("PRAGMA foreign_keys = ON")
        return conn
else:
    import sqlite3 as _dbapi

    DB_PATH = Path(__file__).parent / "golf.db"

    def _raw_connect():
        conn = _dbapi.connect(DB_PATH)
        conn.execute("PRAGMA foreign_keys = ON")
        return conn


class Conn:
    """sqlite3/libsql-agnostic wrapper that returns rows as plain dicts."""

    def __init__(self, raw):
        self.raw = raw

    def query(self, sql, params=()):
        cur = self.raw.execute(sql, params)
        cols = [d[0] for d in cur.description] if cur.description else []
        return [dict(zip(cols, row)) for row in cur.fetchall()]

    def query_one(self, sql, params=()):
        rows = self.query(sql, params)
        return rows[0] if rows else None

    def exec(self, sql, params=()):
        cur = self.raw.execute(sql, params)
        self.raw.commit()
        return cur

    def close(self):
        self.raw.close()

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False


def get_conn():
    return Conn(_raw_connect())


def get_or_create_setting(conn, key, default_factory):
    conn.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    row = conn.query_one("SELECT value FROM app_settings WHERE key=?", (key,))
    if row:
        return row["value"]
    value = default_factory()
    conn.exec(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING",
        (key, value),
    )
    row = conn.query_one("SELECT value FROM app_settings WHERE key=?", (key,))
    return row["value"] if row else value


def set_setting(conn, key, value):
    conn.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
    conn.exec(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (key, value),
    )


def init_db():
    conn = get_conn()
    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS players (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT DEFAULT '',
            notes TEXT DEFAULT '',
            level_override INTEGER,
            class_id INTEGER,
            created_at TEXT DEFAULT (datetime('now'))
        )
        """
    )
    player_cols = {row["name"] for row in conn.query("PRAGMA table_info(players)")}
    if "level_override" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN level_override INTEGER")
    if "class_id" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN class_id INTEGER")
    if "access_code" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN access_code TEXT")
    if "avatar_seed" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN avatar_seed TEXT")
    if "avatar_bg" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN avatar_bg TEXT")
    if "avatar_hair" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN avatar_hair TEXT")
    if "avatar_hair_color" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN avatar_hair_color TEXT")
    if "avatar_skin_color" not in player_cols:
        conn.exec("ALTER TABLE players ADD COLUMN avatar_skin_color TEXT")
    conn.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_players_access_code ON players(access_code)")

    # Give every player a readable "FirstName_LastName" login code. Runs
    # every startup but is idempotent: a player is only touched if their
    # current code doesn't already match their name.
    all_players = conn.query("SELECT id, name, access_code FROM players")
    existing_codes_lower = {p["access_code"].lower() for p in all_players if p["access_code"]}
    for p in all_players:
        expected_base = slugify_name(p["name"]).lower()
        current = (p["access_code"] or "").lower()
        matches = current == expected_base or re.match(rf"^{re.escape(expected_base)}\d+$", current)
        if matches:
            continue
        if p["access_code"]:
            existing_codes_lower.discard(p["access_code"].lower())
        new_code = generate_access_code(p["name"], existing_codes_lower)
        existing_codes_lower.add(new_code.lower())
        conn.exec("UPDATE players SET access_code=? WHERE id=?", (new_code, p["id"]))

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS classes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            sort_order INTEGER DEFAULT 0
        )
        """
    )

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS drills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            description TEXT DEFAULT '',
            sort_order INTEGER DEFAULT 0
        )
        """
    )
    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            drill_id INTEGER NOT NULL REFERENCES drills(id) ON DELETE CASCADE,
            entry_date TEXT NOT NULL,
            value TEXT DEFAULT '',
            UNIQUE(player_id, drill_id, entry_date)
        )
        """
    )

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS quests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            icon TEXT DEFAULT '🎯',
            description TEXT DEFAULT '',
            target INTEGER NOT NULL DEFAULT 1,
            level_index INTEGER NOT NULL DEFAULT 0,
            class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
            quest_type TEXT NOT NULL DEFAULT 'main',
            sort_order INTEGER DEFAULT 0
        )
        """
    )
    quest_cols = {row["name"] for row in conn.query("PRAGMA table_info(quests)")}
    if "level_index" not in quest_cols:
        conn.exec("ALTER TABLE quests ADD COLUMN level_index INTEGER NOT NULL DEFAULT 0")
    if "class_id" not in quest_cols:
        conn.exec("ALTER TABLE quests ADD COLUMN class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE")
    if "quest_type" not in quest_cols:
        conn.exec("ALTER TABLE quests ADD COLUMN quest_type TEXT NOT NULL DEFAULT 'main'")

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS quest_progress (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            quest_id INTEGER NOT NULL REFERENCES quests(id) ON DELETE CASCADE,
            current INTEGER NOT NULL DEFAULT 0,
            UNIQUE(player_id, quest_id)
        )
        """
    )

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
            attendance_date TEXT NOT NULL,
            attendance_time TEXT NOT NULL DEFAULT '',
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            UNIQUE(class_id, attendance_date, attendance_time, player_id)
        )
        """
    )
    attendance_cols_info = conn.query("PRAGMA table_info(attendance)")
    attendance_cols = {c["name"] for c in attendance_cols_info}
    class_id_notnull = any(
        c["name"] == "class_id" and c["notnull"] == 1 for c in attendance_cols_info
    )
    if "attendance_time" not in attendance_cols or class_id_notnull:
        # Older installs: class_id was NOT NULL and/or there was no time
        # column (one session per day per class). Rebuild so a coach can run
        # multiple timed sessions for the same class on the same day.
        conn.exec("ALTER TABLE attendance RENAME TO attendance_old")
        conn.exec(
            """
            CREATE TABLE attendance (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                class_id INTEGER REFERENCES classes(id) ON DELETE CASCADE,
                attendance_date TEXT NOT NULL,
                attendance_time TEXT NOT NULL DEFAULT '',
                player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
                UNIQUE(class_id, attendance_date, attendance_time, player_id)
            )
            """
        )
        if "attendance_time" in attendance_cols:
            conn.exec(
                "INSERT INTO attendance (id, class_id, attendance_date, attendance_time, player_id) "
                "SELECT id, class_id, attendance_date, attendance_time, player_id FROM attendance_old"
            )
        else:
            conn.exec(
                "INSERT INTO attendance (id, class_id, attendance_date, attendance_time, player_id) "
                "SELECT id, class_id, attendance_date, '', player_id FROM attendance_old"
            )
        conn.exec("DROP TABLE attendance_old")

    conn.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")

    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS daily_drills (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            drill_date TEXT NOT NULL,
            drill_id INTEGER NOT NULL REFERENCES drills(id) ON DELETE CASCADE,
            UNIQUE(drill_date, drill_id)
        )
        """
    )

    # Coach notes about a player, one row per note, dated by the session they
    # describe. Private to coaches: never exposed on the junior pages.
    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS player_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
            note_date TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now'))
        )
        """
    )
    conn.exec("CREATE INDEX IF NOT EXISTS idx_player_notes_player ON player_notes(player_id, note_date)")

    # Multi-club support: every pre-existing row belongs to club 1 (D3 Golf
    # Center) via the column default, so nothing already stored changes.
    conn.exec(
        """
        CREATE TABLE IF NOT EXISTS clubs (
            id INTEGER PRIMARY KEY,
            name TEXT NOT NULL
        )
        """
    )
    conn.exec("INSERT OR IGNORE INTO clubs (id, name) VALUES (1, 'DB Golf Center')")
    conn.exec("INSERT OR IGNORE INTO clubs (id, name) VALUES (2, 'SCC Junior')")
    # Existing databases were seeded with the old display name.
    conn.exec("UPDATE clubs SET name='SCC Junior' WHERE id=2 AND name='Sembawang Country Club'")
    conn.exec("UPDATE clubs SET name='DB Golf Center' WHERE id=1 AND name='D3 Golf Center'")
    # Clubs can opt out of the gamified experience (levels, XP, streaks,
    # quests, badges). Sembawang tracks drill results only.
    club_cols = {row["name"] for row in conn.query("PRAGMA table_info(clubs)")}
    if "gamified" not in club_cols:
        conn.exec("ALTER TABLE clubs ADD COLUMN gamified INTEGER NOT NULL DEFAULT 1")
        conn.exec("UPDATE clubs SET gamified=0 WHERE id=2")
    for table in ("players", "drills", "classes", "quests"):
        cols = {row["name"] for row in conn.query(f"PRAGMA table_info({table})")}
        if "club_id" not in cols:
            conn.exec(f"ALTER TABLE {table} ADD COLUMN club_id INTEGER NOT NULL DEFAULT 1")

    # Default drills are the core set shown for every player; regular drills
    # are extras that only appear in a player's log once that player has a
    # record for them. Existing drills stay default, except D3's later
    # additions (ids above the original 8 seeded ones), which become regular.
    # Classes can be scheduled on a weekday and time (e.g. Sat 09:00-10:30),
    # so the main page can list them as a weekly timetable.
    class_cols = {row["name"] for row in conn.query("PRAGMA table_info(classes)")}
    if "day_of_week" not in class_cols:
        conn.exec("ALTER TABLE classes ADD COLUMN day_of_week INTEGER")  # 0=Mon .. 6=Sun
    if "start_time" not in class_cols:
        conn.exec("ALTER TABLE classes ADD COLUMN start_time TEXT NOT NULL DEFAULT ''")
    if "end_time" not in class_cols:
        conn.exec("ALTER TABLE classes ADD COLUMN end_time TEXT NOT NULL DEFAULT ''")

    drill_cols = {row["name"] for row in conn.query("PRAGMA table_info(drills)")}
    if "is_default" not in drill_cols:
        conn.exec("ALTER TABLE drills ADD COLUMN is_default INTEGER NOT NULL DEFAULT 1")
        conn.exec("UPDATE drills SET is_default=0 WHERE club_id=1 AND id>8")

    count = conn.query_one("SELECT COUNT(*) c FROM drills")["c"]
    if count == 0:
        default_drills = [
            ("1m Putts", "24 putts", 1),
            ("2m Putts", "24 putts", 2),
            ("Get Close to the Line Tape", "3 putts from 3m, 4m, 5 & 6m. Measure distance from the tape line", 3),
            ("9holes (Long putts)", "1putt +3pts, 2putts +1pt, 3putts -3", 4),
            ("Climb up & down the ladder", "Using one ball, go up and down the ladder and count how many putts it takes to complete it. The ladder consists of 6 steps, each 45cm wide.", 5),
            ("Super Speed", "Best speed with green stick", 6),
            ("Driver Carry", "Best out of 8", 7),
            ("7-iron Carry", "6 Avg out of 8", 8),
        ]
        for name, desc, order in default_drills:
            conn.exec(
                "INSERT INTO drills (name, description, sort_order) VALUES (?, ?, ?)",
                (name, desc, order),
            )
    conn.close()
