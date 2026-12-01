const express = require("express");
const pool = require("../db/pool");
const { authenticate, requireRole } = require("../middleware/auth");
const { uuid, getClientIp, auditLog } = require("../lib/helpers");
const config = require("../config");

const router = express.Router();
router.use(authenticate);

const EVENT_TYPES = new Set(["mass", "meeting", "wedding", "fiesta", "celebration", "other"]);
const RECURRENCES = new Set(["none", "daily", "weekly", "monthly", "yearly"]);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseEventBody(req, res) {
  const b = req.body || {};
  const title = String(b.title || "").trim().slice(0, 200);
  if (!title) {
    res.status(400).json({ success: false, message: "Title is required" });
    return null;
  }
  const eventDate = String(b.event_date || "").trim();
  if (!DATE_RE.test(eventDate)) {
    res.status(400).json({ success: false, message: "event_date must be YYYY-MM-DD" });
    return null;
  }
  const recurrence = RECURRENCES.has(b.recurrence) ? b.recurrence : "none";
  const recurrenceEnd = DATE_RE.test(String(b.recurrence_end || "")) ? String(b.recurrence_end).trim() : null;
  if (recurrence !== "none" && recurrenceEnd && recurrenceEnd < eventDate) {
    res.status(400).json({ success: false, message: "recurrence_end cannot be before event_date" });
    return null;
  }
  const eventType = EVENT_TYPES.has(b.event_type) ? b.event_type : "other";
  const timeOk = (t) => t == null || /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const startTime = b.start_time ? String(b.start_time).slice(0, 5) : null;
  const endTime = b.end_time ? String(b.end_time).slice(0, 5) : null;
  if (!timeOk(startTime) || !timeOk(endTime)) {
    res.status(400).json({ success: false, message: "Times must be HH:MM (24h)" });
    return null;
  }
  const isAllDay = Boolean(b.is_all_day) || !startTime;
  return {
    title,
    description: String(b.description || "").trim().slice(0, 2000) || null,
    event_type: eventType,
    event_date: eventDate,
    start_time: isAllDay ? null : startTime,
    end_time: isAllDay ? null : endTime,
    location: String(b.location || "").trim().slice(0, 200) || null,
    is_all_day: isAllDay,
    recurrence,
    recurrence_end: recurrence === "none" ? null : recurrenceEnd,
  };
}

const dayMs = 24 * 60 * 60 * 1000;
const iso = (d) => d.toISOString().slice(0, 10);
/**
 * Normalize a DATE column value to "YYYY-MM-DD". The pg driver returns DATE
 * as a Date object at LOCAL midnight — using local getters recovers the
 * stored calendar day regardless of server timezone.
 */
const dateOnly = (v) => {
  if (v == null) return null;
  if (v instanceof Date) {
    const y = v.getFullYear();
    const m = String(v.getMonth() + 1).padStart(2, "0");
    const d = String(v.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(v).slice(0, 10);
};
const MAX_OCCURRENCES = 370;
const day = (s) => new Date(`${s}T00:00:00Z`);

function expandDaily(anchor, lo, hi, out) {
  let t = lo.getTime();
  const end = hi.getTime();
  while (t <= end && out.length < MAX_OCCURRENCES) {
    out.push(iso(new Date(t)));
    t += dayMs;
  }
}

function expandWeekly(anchor, lo, hi, out) {
  const first = new Date(lo);
  first.setTime(first.getTime() + ((anchor.getUTCDay() - first.getUTCDay() + 7) % 7) * dayMs);
  let t = first.getTime();
  const end = hi.getTime();
  while (t <= end && out.length < MAX_OCCURRENCES) {
    out.push(iso(new Date(t)));
    t += 7 * dayMs;
  }
}

function expandMonthly(anchor, lo, hi, out) {
  const dom = anchor.getUTCDate();
  let mi = 0;
  for (;;) {
    const d = new Date(Date.UTC(lo.getUTCFullYear(), lo.getUTCMonth() + mi, 1));
    if (d > hi || out.length >= MAX_OCCURRENCES) break;
    const occ = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), dom));
    // Skip months lacking the day (e.g. the 31st in February) and the pre-anchor range.
    if (occ.getUTCMonth() === d.getUTCMonth() && occ >= lo && occ <= hi && occ >= anchor) {
      out.push(iso(occ));
    }
    mi += 1;
  }
}

function expandYearly(anchor, lo, hi, out) {
  const m = anchor.getUTCMonth();
  const dom = anchor.getUTCDate();
  let yi = 0;
  for (;;) {
    const yr = lo.getUTCFullYear() + yi;
    if (yr > hi.getUTCFullYear() || out.length >= MAX_OCCURRENCES) break;
    const occ = new Date(Date.UTC(yr, m, dom));
    if (occ.getUTCMonth() === m && occ >= lo && occ <= hi && occ >= anchor) {
      out.push(iso(occ));
    }
    yi += 1;
  }
}

const EXPANDERS = {
  daily: expandDaily,
  weekly: expandWeekly,
  monthly: expandMonthly,
  yearly: expandYearly,
};

/**
 * Expand a recurring event into concrete occurrences within [from, to].
 * The anchor event_date supplies the weekday / day-of-month / month+day rule.
 * Occurrences keep the parent id so edits apply to the whole series.
 */
function expandOccurrences(ev, from, to) {
  const start = dateOnly(ev.event_date);
  const end = dateOnly(ev.recurrence_end);
  const anchor = day(start);
  const lo = new Date(Math.max(anchor, day(from)));
  const hi = new Date(Math.min(end ? day(end) : day(to), day(to)));
  if (hi < lo) return [];
  const out = [];
  const expander = EXPANDERS[ev.recurrence];
  if (expander) expander(anchor, lo, hi, out);
  return out.map((date) => ({ ...ev, event_date: date }));
}

// GET /api/events?from=YYYY-MM-DD&to=YYYY-MM-DD — parish events for all members
router.get("/", async (req, res) => {
  try {
    const from = DATE_RE.test(String(req.query.from || "")) ? String(req.query.from) : "0001-01-01";
    const to = DATE_RE.test(String(req.query.to || "")) ? String(req.query.to) : "9999-12-31";
    const { rows } = await pool.query(
      `SELECT e.*, u.name AS created_by_name
       FROM parish_events e
       LEFT JOIN users u ON u.id = e.created_by
       WHERE e.parish_id = $1 AND (
         (e.recurrence = 'none' AND e.event_date >= $2 AND e.event_date <= $3)
         OR (e.recurrence <> 'none' AND e.event_date <= $3
             AND (e.recurrence_end IS NULL OR e.recurrence_end >= $2))
       )
       ORDER BY e.event_date ASC, e.start_time ASC NULLS FIRST`,
      [config.parish.id, from, to]
    );
    const expanded = rows.flatMap((ev) => {
      const normalized = { ...ev, event_date: dateOnly(ev.event_date), recurrence_end: dateOnly(ev.recurrence_end) };
      return ev.recurrence === "none" ? [normalized] : expandOccurrences(normalized, from, to);
    });
    expanded.sort((a, b) =>
      String(a.event_date).localeCompare(String(b.event_date))
      || String(a.start_time || "").localeCompare(String(b.start_time || ""))
      || String(a.title).localeCompare(String(b.title)));
    res.json({ success: true, data: expanded });
  } catch (err) {
    console.error("List events error:", err.message);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

/**
 * POST /api/events/seed-defaults — admin only.
 * Inserts the parish's regular liturgical schedule as real recurring events
 * (fully editable afterwards). Idempotent: a seed is skipped if an event
 * with the same title already exists for this parish.
 */
const DEFAULT_SCHEDULE = [
  { title: "Daily Mass", event_type: "mass", event_date: "2026-01-01", start_time: "06:00", is_all_day: false, recurrence: "daily", location: "Main Church", description: "Regular weekday Eucharistic celebration." },
  { title: "Holy Rosary", event_type: "celebration", event_date: "2026-01-01", start_time: "17:30", is_all_day: false, recurrence: "daily", location: "Main Church", description: "Community praying of the Holy Rosary." },
  { title: "Sunday Mass", event_type: "mass", event_date: "2026-01-04", start_time: "08:00", is_all_day: false, recurrence: "weekly", location: "Main Church", description: "Main Sunday Eucharistic celebration." },
  { title: "Sunday Afternoon Mass", event_type: "mass", event_date: "2026-01-04", start_time: "16:00", is_all_day: false, recurrence: "weekly", location: "Main Church" },
  { title: "Confession", event_type: "celebration", event_date: "2026-01-03", start_time: "16:00", is_all_day: false, recurrence: "weekly", location: "Confessional", description: "Sacrament of Reconciliation." },
  { title: "First Friday Devotion", event_type: "celebration", event_date: "2026-01-02", is_all_day: true, recurrence: "monthly", description: "Devotion to the Sacred Heart, first Friday of each month." },
  { title: "BEC Monthly Meeting", event_type: "meeting", event_date: "2026-01-15", start_time: "18:00", is_all_day: false, recurrence: "monthly", location: "Parish Hall" },
  { title: "Parish Fiesta — St. Raphael the Archangel", event_type: "fiesta", event_date: "2026-10-24", is_all_day: true, recurrence: "yearly", description: "Annual feast of our patron, St. Raphael the Archangel." },
  { title: "Christmas Mass", event_type: "mass", event_date: "2026-12-25", start_time: "08:00", is_all_day: false, recurrence: "yearly", location: "Main Church" },
  { title: "Holy Week Services", event_type: "fiesta", event_date: "2027-04-01", is_all_day: true, recurrence: "yearly", description: "Triduum liturgies during Holy Week." },
];

router.post("/seed-defaults", requireRole("admin", "superadmin"), async (req, res) => {
  try {
    const { rows: existing } = await pool.query(
      "SELECT title FROM parish_events WHERE parish_id = $1",
      [config.parish.id]
    );
    const have = new Set(existing.map((r) => r.title));
    const toAdd = DEFAULT_SCHEDULE.filter((e) => !have.has(e.title));
    // Inserts are independent (duplicates already filtered) — run concurrently.
    await Promise.all(toAdd.map((e) => pool.query(
      `INSERT INTO parish_events
         (id, parish_id, title, description, event_type, event_date, start_time, end_time, location, is_all_day, recurrence, recurrence_end, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,$8,$9,$10,NULL,$11)`,
      [uuid(), config.parish.id, e.title, e.description || null, e.event_type, e.event_date,
       e.start_time || null, e.location || null, e.is_all_day, e.recurrence, req.user.id]
    )));
    await auditLog(req.user.id, "seed_default_events", "parish_event", null, getClientIp(req));
    res.json({ success: true, data: { inserted: toAdd.length, skipped: DEFAULT_SCHEDULE.length - toAdd.length } });
  } catch (err) {
    console.error("Seed events error:", err.message);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// POST /api/events — admin only
router.post("/", requireRole("admin", "superadmin"), async (req, res) => {
  const v = parseEventBody(req, res);
  if (!v) return;
  try {
    const id = uuid();
    const { rows } = await pool.query(
      `INSERT INTO parish_events
         (id, parish_id, title, description, event_type, event_date, start_time, end_time, location, is_all_day,
          recurrence, recurrence_end, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [id, config.parish.id, v.title, v.description, v.event_type, v.event_date,
       v.start_time, v.end_time, v.location, v.is_all_day,
       v.recurrence, v.recurrence_end, req.user.id]
    );
    await auditLog(req.user.id, "create_event", "parish_event", id, getClientIp(req));
    res.status(201).json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("Create event error:", err.message);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// PUT /api/events/:id — admin only
router.put("/:id", requireRole("admin", "superadmin"), async (req, res) => {
  const v = parseEventBody(req, res);
  if (!v) return;
  try {
    const { rows } = await pool.query(
      `UPDATE parish_events SET
         title=$2, description=$3, event_type=$4, event_date=$5,
         start_time=$6, end_time=$7, location=$8, is_all_day=$9,
         recurrence=$10, recurrence_end=$11, updated_at=now()
       WHERE id=$1 AND parish_id=$12
       RETURNING *`,
      [req.params.id, v.title, v.description, v.event_type, v.event_date,
       v.start_time, v.end_time, v.location, v.is_all_day,
       v.recurrence, v.recurrence_end, config.parish.id]
    );
    if (!rows[0]) return res.status(404).json({ success: false, message: "Event not found" });
    await auditLog(req.user.id, "update_event", "parish_event", req.params.id, getClientIp(req));
    res.json({ success: true, data: rows[0] });
  } catch (err) {
    console.error("Update event error:", err.message);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

// DELETE /api/events/:id — admin only
router.delete("/:id", requireRole("admin", "superadmin"), async (req, res) => {
  try {
    const { rowCount } = await pool.query(
      "DELETE FROM parish_events WHERE id = $1 AND parish_id = $2",
      [req.params.id, config.parish.id]
    );
    if (!rowCount) return res.status(404).json({ success: false, message: "Event not found" });
    await auditLog(req.user.id, "delete_event", "parish_event", req.params.id, getClientIp(req));
    res.json({ success: true, message: "Event deleted" });
  } catch (err) {
    console.error("Delete event error:", err.message);
    res.status(500).json({ success: false, message: "Internal server error" });
  }
});

module.exports = router;
