// The single match record for the app, plus every operation on it.
// State lives in React and is mirrored into localStorage on every change.

import { createContext, useContext, useEffect, useState } from 'react';

export const PLAYER_NAMES = [
  'BB', 'TP', 'TL', 'LJ', 'JE', 'RM', 'AM', 'JA',
  'OO', 'MHB', 'IC', 'TF', 'LP', 'EB',
];

// Period states: 0 = unset (grey), 1 = played (green), 2 = flagged (red).
export const PERIOD_UNSET = 0;
export const PERIOD_GREEN = 1;
export const PERIOD_RED = 2;

// Training attendance marks: 0 = not marked, 1 = attended (Y, green),
// 2 = absent (N, red). The same three-state discipline as the period grid.
export const TRAINING_UNSET = 0;
export const TRAINING_Y = 1;
export const TRAINING_N = 2;

// The POTM field's whole-squad value: the award went to everyone available
// for the match.
export const POTM_ALL = 'All';

const STORE_KEY = 'matchday.v2';
const LEGACY_KEY = 'matchday.v1';
const SAVED_KEY = 'matchday.saved.v1';
const SEASONS_KEY = 'matchday.seasons.v1';
const TRAINING_KEY = 'matchday.training.v1';

export function todayISO() {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 10);
}

function makePlayer(name) {
  return {
    name,
    displayName: '',
    squadNumber: '',
    periods: [0, 0, 0, 0, 0, 0, 0, 0],
    goals: 0,
    assists: 0,
  };
}

// --- The match clock -------------------------------------------------------
// Time is read off the wall clock rather than counted in ticks, so the minute is
// still right after the phone has been locked or the app sent to the background.
// offsetMs is the minute the clock counts on from — 45' for a second half, say.

export function makeClock() {
  return {
    running: false,
    stopped: false,
    startedAt: null,
    elapsedMs: 0,
    offsetMs: 0,
    // Everything timed across the whole match, banked each time the start
    // minute is moved on — so four stop-and-restart quarters still add up.
    timedMs: 0,
  };
}

/// Time counted since the clock was started, ignoring the start minute.
export function sessionMs(clock, at = Date.now()) {
  if (!clock) return 0;
  const banked =
    Number.isFinite(clock.elapsedMs) && clock.elapsedMs > 0 ? clock.elapsedMs : 0;
  const run =
    clock.running && Number.isFinite(clock.startedAt)
      ? Math.max(0, at - clock.startedAt)
      : 0;
  return banked + run;
}

/// Everything timed across the whole match, start-minute offsets aside: the
/// running total is banked each time the clock is moved on, so several
/// stop-and-restart segments add up to one figure.
export function totalTimedMs(clock, at = Date.now()) {
  if (!clock) return 0;
  const banked =
    Number.isFinite(clock.timedMs) && clock.timedMs > 0 ? clock.timedMs : 0;
  return banked + sessionMs(clock, at);
}

/// The match time on the clock: the start minute plus everything timed since.
export function clockTotalMs(clock, at = Date.now()) {
  if (!clock) return 0;
  const offset =
    Number.isFinite(clock.offsetMs) && clock.offsetMs > 0 ? clock.offsetMs : 0;
  return offset + sessionMs(clock, at);
}

/// The match minute the clock is sitting in — what a goal or a sub is logged at.
export function clockMinute(clock, at = Date.now()) {
  return Math.max(1, Math.min(120, Math.floor(clockTotalMs(clock, at) / 60000) + 1));
}

/// 'ready' | 'running' | 'paused' | 'stopped'
export function clockState(clock) {
  if (!clock) return 'ready';
  if (clock.running) return 'running';
  if (clock.stopped) return 'stopped';
  return sessionMs(clock) > 0 ? 'paused' : 'ready';
}

export const CLOCK_STATE_LABELS = {
  ready: 'Ready',
  running: 'Running',
  paused: 'Paused',
  stopped: 'Full Time',
};

/// "07:42", or "1:07:42" once past the hour.
export function formatClock(ms) {
  const total = Math.max(0, Math.round((Number.isFinite(ms) ? ms : 0) / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const rest = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  return hours > 0 ? `${hours}:${rest}` : rest;
}

// Stored clock data from an older shape must never crash the launch.
function normaliseClock(raw) {
  const c = raw && typeof raw === 'object' ? raw : {};
  const running = c.running === true && Number.isFinite(c.startedAt);
  // Records from before the clock was reworked timed the match in eight periods;
  // whatever they banked becomes time on this clock.
  const legacy = (Array.isArray(c.periodMs) ? c.periodMs : []).reduce(
    (n, ms) => n + (Number.isFinite(ms) && ms > 0 ? ms : 0),
    0
  );
  const elapsed = Number.isFinite(c.elapsedMs) && c.elapsedMs > 0 ? c.elapsedMs : 0;
  const offset = Number.isFinite(c.offsetMs) && c.offsetMs > 0 ? c.offsetMs : 0;
  const timedMs =
    Number.isFinite(c.timedMs) && c.timedMs > 0
      ? c.timedMs
      : // Records from before the running total was tracked moved the start
        // minute on to wherever the clock read, so it stands in for the time
        // already timed.
        offset;
  return {
    running,
    stopped: c.stopped === true && !running,
    startedAt: running ? c.startedAt : null,
    elapsedMs: elapsed + legacy,
    offsetMs: offset,
    timedMs,
  };
}

// A clock caught mid-run, ready for history: the run is banked and it stops, so a
// saved time never creeps forward.
function freezeClock(raw) {
  const clock = normaliseClock(raw);
  return {
    ...clock,
    running: false,
    startedAt: null,
    elapsedMs: sessionMs(clock),
    timedMs: totalTimedMs(clock),
  };
}

export function makeMatch() {
  return {
    opposition: '',
    homeAway: '',
    // Which division the match belongs to — JPL or PDJAL, say — and what
    // kind of fixture it is: League, Cup, and so on. Both are set on the
    // Match Info tab; their option lists are editable in Settings.
    competition: '',
    type: '',
    date: todayISO(),
    result: '',
    // Player of the match, picked from the squad list on the Match Info tab.
    // A shared award stores every name joined with ", "; POTM_ALL stores the
    // whole-squad award.
    potm: '',
    // Planned length of the game in minutes — 60 or 80, say. 0 until it is
    // set on the Match Info tab; used as the yardstick for minutes played.
    gameLength: 0,
    // How many of the grid's eight period columns this match spans — 4 for a
    // 60-minute game with subs every 15 minutes, say. 0 means work it out
    // from the furthest column the squad actually marked.
    periodsUsed: 0,
    // Set once the match has been written to history, so saving again updates
    // that same record instead of piling up duplicates.
    savedId: null,
    players: PLAYER_NAMES.map(makePlayer),
    goalTimes: [],
    subs: [],
    clock: makeClock(),
  };
}

// Older records stored booleans; true becomes green.
function toPeriodState(value) {
  if (value === true || value === 1) return PERIOD_GREEN;
  if (value === 2) return PERIOD_RED;
  return PERIOD_UNSET;
}

// Defensive: stored data from an older shape must never crash the launch.
function normalise(raw) {
  const base = makeMatch();
  if (!raw || typeof raw !== 'object') return base;

  const storedPlayers = Array.isArray(raw.players) ? raw.players : [];
  const seen = new Set();
  const players = [];
  storedPlayers.forEach((p) => {
    const name = p && typeof p.name === 'string' ? p.name.trim() : '';
    if (!name || seen.has(name.toLowerCase())) return;
    seen.add(name.toLowerCase());
    const periods = Array.isArray(p.periods) ? p.periods : [];
    players.push({
      name,
      displayName: typeof p.displayName === 'string' ? p.displayName : '',
      squadNumber: typeof p.squadNumber === 'string' ? p.squadNumber : '',
      periods: Array.from({ length: 8 }, (_, i) => toPeriodState(periods[i])),
      goals: Number.isFinite(p.goals) ? p.goals : 0,
      assists: Number.isFinite(p.assists) ? p.assists : 0,
    });
  });

  const goalTimes = (Array.isArray(raw.goalTimes) ? raw.goalTimes : []).map((g, i) => ({
    id: g && g.id ? g.id : `g${i}-${Math.random().toString(36).slice(2, 8)}`,
    minute: g && Number.isFinite(g.minute) ? g.minute : 1,
    scorer: g && typeof g.scorer === 'string' ? g.scorer : '',
    assist: g && typeof g.assist === 'string' ? g.assist : '',
    notes: g && typeof g.notes === 'string' ? g.notes : '',
  }));

  const subs = (Array.isArray(raw.subs) ? raw.subs : []).map((s, i) => ({
    id: s && s.id ? s.id : `s${i}-${Math.random().toString(36).slice(2, 8)}`,
    minute: s && Number.isFinite(s.minute) ? s.minute : 1,
    on: s && typeof s.on === 'string' ? s.on : '',
    off: s && typeof s.off === 'string' ? s.off : '',
    notes: s && typeof s.notes === 'string' ? s.notes : '',
  }));

  return {
    opposition: typeof raw.opposition === 'string' ? raw.opposition : '',
    homeAway: typeof raw.homeAway === 'string' ? raw.homeAway : '',
    competition:
      typeof raw.competition === 'string' ? raw.competition : '',
    type: typeof raw.type === 'string' ? raw.type : '',
    date: typeof raw.date === 'string' && raw.date ? raw.date.slice(0, 10) : base.date,
    result: typeof raw.result === 'string' ? raw.result : '',
    potm: typeof raw.potm === 'string' ? raw.potm : '',
    gameLength:
      Number.isFinite(raw.gameLength) && raw.gameLength > 0
        ? Math.min(200, Math.round(raw.gameLength))
        : 0,
    periodsUsed:
      Number.isFinite(raw.periodsUsed) && raw.periodsUsed > 0
        ? Math.min(8, Math.round(raw.periodsUsed))
        : 0,
    savedId: typeof raw.savedId === 'string' ? raw.savedId : null,
    players: players.length ? players : base.players,
    goalTimes,
    subs,
    clock: normaliseClock(raw.clock),
  };
}

// --- Minutes played ----------------------------------------------------------
// Who was on the pitch, and for how long. When the clock has been used, the
// total comes from the substitution log: green Period 1 players are on from
// kick-off, each logged sub moves its pair at that minute, and anyone still
// on comes off at full time. Without the clock, each green period in the
// grid counts as one period of the game length set on the Match Info tab,
// where "a period" is one of the columns the squad actually marked — the
// estimate divides the game by the periods used, not always by eight.

/// How many of the grid's eight period columns a match spans: the explicit
/// override (match.periodsUsed) when set, otherwise the furthest column
/// anyone marked — so a 60-minute game logged in four periods estimates
/// correctly without any extra work.
export function effectivePeriodsUsed(match) {
  const override =
    Number.isFinite(match?.periodsUsed) ? Math.round(match.periodsUsed) : 0;
  if (override > 0 && override <= 8) return override;

  let used = 0;
  (Array.isArray(match?.players) ? match.players : []).forEach((p) => {
    if (!Array.isArray(p.periods)) return;
    p.periods.forEach((s, i) => {
      if (s !== PERIOD_UNSET && i + 1 > used) used = i + 1;
    });
  });
  return used || 8;
}

export function computePlayerMinutes(match) {
  const players = Array.isArray(match?.players) ? match.players : [];
  const minutes = new Map();
  const totalMs = clockTotalMs(match?.clock);

  if (totalMs >= 60000) {
    const fullTime = Math.max(1, Math.floor(totalMs / 60000));
    const onSince = new Map();
    const enter = (name, at) => {
      if (name && !onSince.has(name)) {
        onSince.set(name, Math.max(0, Math.min(at, fullTime)));
      }
    };
    const exit = (name, at) => {
      if (!name || !onSince.has(name)) return;
      const from = onSince.get(name);
      const to = Math.max(0, Math.min(at, fullTime));
      minutes.set(name, (minutes.get(name) || 0) + Math.max(0, to - from));
      onSince.delete(name);
    };
    players
      .filter((p) => p.periods[0] === PERIOD_GREEN)
      .forEach((p) => enter(p.name, 0));
    [...(Array.isArray(match.subs) ? match.subs : [])]
      .slice()
      .sort((a, b) => a.minute - b.minute)
      .forEach((s) => {
        exit(s.off, s.minute);
        enter(s.on, s.minute);
      });
    onSince.forEach((_from, name) => exit(name, fullTime));
    return { source: 'clock', fullTime, minutes };
  }

  const gameLength = Number.isFinite(match?.gameLength) ? match.gameLength : 0;
  if (gameLength > 0) {
    const periodsUsed = effectivePeriodsUsed(match);
    const per = gameLength / periodsUsed;
    players.forEach((p) => {
      const greens = p.periods.filter((s) => s === PERIOD_GREEN).length;
      minutes.set(p.name, Math.round(greens * per));
    });
    return { source: 'periods', fullTime: gameLength, minutes, periodsUsed };
  }

  return { source: 'none', fullTime: 0, minutes };
}

// The full names and squad numbers typed on the Squad tab belong to the
// roster, not to any one match — the same constant squad a match reset
// keeps. When a match is brought in from history or an import, its roster
// is reconciled with the squad on the phone now: every player in the
// incoming match keeps the full name and squad number the Squad tab holds
// for them (the incoming values stand in only where the roster has none),
// and squad members the incoming match doesn't list are carried over at
// the end of the list, so nothing typed on the Squad tab is ever lost.
function reconcileSquad(incomingPlayers, currentPlayers) {
  const roster = new Map(
    (Array.isArray(currentPlayers) ? currentPlayers : []).map((p) => [
      (p.name || '').toLowerCase(),
      p,
    ])
  );
  const merged = (Array.isArray(incomingPlayers) ? incomingPlayers : []).map(
    (p) => {
      const known = roster.get((p.name || '').toLowerCase());
      if (!known) return p;
      return {
        ...p,
        displayName:
          (typeof known.displayName === 'string' && known.displayName) ||
          (typeof p.displayName === 'string' ? p.displayName : ''),
        squadNumber:
          (typeof known.squadNumber === 'string' && known.squadNumber) ||
          (typeof p.squadNumber === 'string' ? p.squadNumber : ''),
      };
    }
  );
  const seen = new Set(
    merged.map((p) => (p.name || '').toLowerCase())
  );
  (Array.isArray(currentPlayers) ? currentPlayers : []).forEach((p) => {
    if (!p.name || seen.has(p.name.toLowerCase())) return;
    seen.add(p.name.toLowerCase());
    merged.push({
      ...makePlayer(p.name),
      displayName: typeof p.displayName === 'string' ? p.displayName : '',
      squadNumber: typeof p.squadNumber === 'string' ? p.squadNumber : '',
    });
  });
  return merged;
}

function loadMatch() {
  try {
    const raw = localStorage.getItem(STORE_KEY) || localStorage.getItem(LEGACY_KEY);
    return raw ? normalise(JSON.parse(raw)) : makeMatch();
  } catch {
    return makeMatch();
  }
}

// --- Seasons ---------------------------------------------------------------
// Matches are filed under a season, and exactly one season is current:
// every newly saved match lands in the current season.

function makeSeason(name) {
  return {
    id: crypto.randomUUID(),
    name,
    createdAt: new Date().toISOString(),
    // How many of the season's oldest games — in date played order — carry
    // minutes the app counted wrongly. Their minutes and % are left out of
    // the season totals; an imported percentage can stand in for them.
    minutesCutoff: 0,
    // Per-player percentages imported from the coach's spreadsheet — name ->
    // { games, pct } — standing in for the app's own minutes over those
    // excluded games.
    minutesOverrides: {},
  };
}

function loadSeasonStore() {
  let seasons = [];
  let currentId = null;
  try {
    const raw = localStorage.getItem(SEASONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed && parsed.seasons)) {
        seasons = parsed.seasons
          .filter((s) => s && typeof s === 'object' && typeof s.id === 'string')
          .map((s) => ({
            id: s.id,
            name: typeof s.name === 'string' && s.name.trim() ? s.name : 'Season',
            createdAt:
              typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
            minutesCutoff: Number.isFinite(s.minutesCutoff)
              ? Math.max(0, Math.round(s.minutesCutoff))
              : 0,
            minutesOverrides:
              s.minutesOverrides &&
              typeof s.minutesOverrides === 'object' &&
              !Array.isArray(s.minutesOverrides)
                ? s.minutesOverrides
                : {},
          }));
        if (typeof parsed.currentId === 'string') currentId = parsed.currentId;
      }
    }
  } catch {
    /* fall through to a fresh default season */
  }
  if (!seasons.length) seasons = [makeSeason('Default Season')];
  if (!seasons.some((s) => s.id === currentId)) currentId = seasons[0].id;
  return { seasons, currentId };
}

// Saved match history: newest first, each an immutable snapshot of a match,
// filed under a season. Records from before seasons existed land in the
// default season.
function loadSaved(seasonList, defaultSeasonId) {
  const known = new Set((seasonList || []).map((s) => s.id));
  try {
    const raw = localStorage.getItem(SAVED_KEY);
    const list = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) return [];
    return list
      .filter((r) => r && typeof r === 'object' && typeof r.id === 'string')
      .map((r) => {
        // One-off backfill for records saved before the JPL/PDJAL and Type
        // fields existed: an 80-minute game is JPL, anything else PDJAL, and
        // every type is League. Runs once — the migrated records are written
        // straight back with the field set, so it never fires again.
        const needsBackfill =
          r.match && typeof r.match === 'object' && r.match.competition === undefined;
        const match = normalise(r.match);
        if (needsBackfill) {
          match.competition = match.gameLength === 80 ? 'JPL' : 'PDJAL';
          match.type = 'League';
        }
        return {
          id: r.id,
          savedAt: typeof r.savedAt === 'string' ? r.savedAt : new Date().toISOString(),
          seasonId:
            typeof r.seasonId === 'string' && known.has(r.seasonId)
              ? r.seasonId
              : defaultSeasonId,
          match,
        };
      });
  } catch {
    return [];
  }
}

// --- Training attendance -----------------------------------------------------
// Saved training sessions, keyed by their date: one record per day, holding
// each player's Y/N mark. Static data — a match reset never touches it, the
// same way the squad roster rides through.

function loadTraining() {
  try {
    const raw = localStorage.getItem(TRAINING_KEY);
    return raw ? normaliseTraining(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

function normaliseTraining(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  raw.forEach((s) => {
    if (!s || typeof s !== 'object') return;
    const date = typeof s.date === 'string' ? s.date.slice(0, 10) : '';
    if (!date || seen.has(date)) return;
    seen.add(date);
    out.push({
      id: typeof s.id === 'string' && s.id ? s.id : crypto.randomUUID(),
      date,
      attendance: cleanAttendance(s.attendance),
    });
  });
  return out;
}

// Only genuine marks are kept — a stored map from an older shape can't
// crash the launch, and unset values never travel.
function cleanAttendance(raw) {
  const clean = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return clean;
  Object.entries(raw).forEach(([name, v]) => {
    if (typeof name === 'string' && name && (v === TRAINING_Y || v === TRAINING_N)) {
      clean[name] = v;
    }
  });
  return clean;
}

// Fold imported sessions into what is saved already, upserting by date:
// an existing date keeps its record and its id, with the incoming marks
// merged in per player — a player the file doesn't mention keeps their mark.
function mergeTrainingRows(existing, rows) {
  const next = (Array.isArray(existing) ? existing : []).map((s) => ({
    ...s,
    attendance: { ...s.attendance },
  }));
  (Array.isArray(rows) ? rows : []).forEach((row) => {
    if (!row || typeof row.date !== 'string') return;
    const date = row.date.slice(0, 10);
    if (!date) return;
    const at = next.findIndex((s) => s.date === date);
    const incoming = cleanAttendance(row.attendance);
    if (at >= 0) {
      next[at] = { ...next[at], attendance: { ...next[at].attendance, ...incoming } };
    } else {
      next.push({ id: crypto.randomUUID(), date, attendance: incoming });
    }
  });
  return next;
}

// One player's attendance record across every saved session: how many
// sessions they were marked present for against the number of sessions
// saved — the % the player profile shows. Unmarked players count as out.
export function trainingAttendance(sessions, playerName) {
  const list = Array.isArray(sessions) ? sessions : [];
  const total = list.length;
  if (!total) return { attended: 0, total: 0, pct: null };
  const attended = list.reduce(
    (n, s) => n + (s && s.attendance && s.attendance[playerName] === TRAINING_Y ? 1 : 0),
    0
  );
  return { attended, total, pct: Math.round((100 * attended) / total) };
}

const MatchContext = createContext(null);

export function useMatch() {
  return useContext(MatchContext);
}

export function MatchProvider({ children }) {
  const [match, setMatch] = useState(loadMatch);
  const seasonStore = loadSeasonStore();
  const [seasons, setSeasons] = useState(seasonStore.seasons);
  const [currentSeasonId, setCurrentSeasonId] = useState(seasonStore.currentId);
  const [savedMatches, setSavedMatches] = useState(() =>
    loadSaved(seasonStore.seasons, seasonStore.currentId)
  );
  // Training attendance — static data that rides through every match reset.
  const [trainingSessions, setTrainingSessions] = useState(loadTraining);

  // Which match the Home screen shows its fixture for: null is the match being
  // worked on, otherwise the id of a saved match. Ephemeral view state, not
  // persisted.
  const [homeViewId, setHomeViewId] = useState(null);
  // The saved match open in the Saved tab's detail view, so other screens
  // (Home) can jump straight to it. Also ephemeral.
  const [savedOpenId, setSavedOpenId] = useState(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(match));
    } catch {
      /* storage full or unavailable — the app keeps working in memory */
    }
  }, [match]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_KEY, JSON.stringify(savedMatches));
    } catch {
      /* storage full or unavailable — the app keeps working in memory */
    }
  }, [savedMatches]);

  useEffect(() => {
    try {
      localStorage.setItem(
        SEASONS_KEY,
        JSON.stringify({ seasons, currentId: currentSeasonId })
      );
    } catch {
      /* storage full or unavailable — the app keeps working in memory */
    }
  }, [seasons, currentSeasonId]);

  useEffect(() => {
    try {
      localStorage.setItem(TRAINING_KEY, JSON.stringify(trainingSessions));
    } catch {
      /* storage full or unavailable — the app keeps working in memory */
    }
  }, [trainingSessions]);

  // The season newly saved matches are filed under.
  const currentSeason =
    seasons.find((s) => s.id === currentSeasonId) || seasons[0] || null;

  const addSeason = (rawName) => {
    const name = (rawName || '').trim() || 'New Season';
    const season = makeSeason(name);
    setSeasons((list) => [...list, season]);
    setCurrentSeasonId(season.id);
    return season;
  };

  const setCurrentSeason = (id) => {
    if (!seasons.some((s) => s.id === id)) return;
    setCurrentSeasonId(id);
  };

  const renameSeason = (id, rawName) => {
    const name = (rawName || '').trim();
    if (!name) return;
    setSeasons((list) => list.map((s) => (s.id === id ? { ...s, name } : s)));
  };

  // Change a season's own settings — the minutes cutoff and the imported
  // percentages live beside its name.
  const updateSeason = (id, patch) => {
    setSeasons((list) =>
      list.map((s) => (s.id === id ? { ...s, ...patch } : s))
    );
  };

  // A season still holding matches cannot be deleted — its records would be
  // orphaned. Move or delete its matches first.
  const deleteSeason = (id) => {
    if (seasons.length <= 1) return false;
    if (savedMatches.some((r) => r.seasonId === id)) return false;
    const rest = seasons.filter((s) => s.id !== id);
    setSeasons(rest);
    if (currentSeasonId === id) setCurrentSeasonId(rest[0].id);
    return true;
  };

  // Re-file one or more saved matches into another season.
  const moveMatchesToSeason = (ids, seasonId) => {
    const wanted = new Set(Array.isArray(ids) ? ids : []);
    if (!wanted.size || !seasons.some((s) => s.id === seasonId)) return;
    setSavedMatches((list) =>
      list.map((r) => (wanted.has(r.id) ? { ...r, seasonId } : r))
    );
  };

  // Write (or rewrite) a training session under its date. Saving again for
  // a date that already has a session updates that record instead of piling
  // up duplicates — the same upsert discipline as saveCurrentMatch.
  const saveTrainingSession = (date, attendance) => {
    if (!date) return;
    setTrainingSessions((list) => {
      const clean = cleanAttendance(attendance);
      if (list.some((s) => s.date === date)) {
        return list.map((s) =>
          s.date === date ? { ...s, attendance: clean } : s
        );
      }
      return [...list, { id: crypto.randomUUID(), date, attendance: clean }];
    });
  };

  const deleteTrainingSession = (id) =>
    setTrainingSessions((list) => list.filter((s) => s.id !== id));

  // Fold a parsed import into the saved sessions, upserting by date.
  const importTrainingSessions = (incoming) => {
    const rows = Array.isArray(incoming) ? incoming : [];
    if (!rows.length) return 0;
    setTrainingSessions((list) => mergeTrainingRows(list, rows));
    return rows.length;
  };

  const value = {
    match,
    savedMatches,
    seasons,
    currentSeasonId,
    currentSeason,
    addSeason,
    setCurrentSeason,
    renameSeason,
    updateSeason,
    deleteSeason,
    moveMatchesToSeason,
    trainingSessions,
    saveTrainingSession,
    deleteTrainingSession,
    importTrainingSessions,
    homeViewId,
    setHomeView: setHomeViewId,
    savedOpenId,
    setSavedOpenId,

    setOpposition: (opposition) => setMatch((m) => ({ ...m, opposition })),

    setHomeAway: (homeAway) => setMatch((m) => ({ ...m, homeAway })),

    setDate: (date) => setMatch((m) => ({ ...m, date })),

    setResult: (result) => setMatch((m) => ({ ...m, result })),

    setPotm: (potm) => setMatch((m) => ({ ...m, potm })),

    // Toggle one player — or the whole-squad POTM_ALL option — in or out of
    // the player-of-the-match list. Picking "All" clears the named picks;
    // picking a name clears "All".
    togglePotm: (name) =>
      setMatch((m) => {
        const current = potmList(m.potm);
        const all = current[0] === POTM_ALL;
        let next;
        if (name === POTM_ALL) {
          next = all ? [] : [POTM_ALL];
        } else if (all) {
          next = [name];
        } else if (current.includes(name)) {
          next = current.filter((n) => n !== name);
        } else {
          next = [...current, name];
        }
        return { ...m, potm: next.join(', ') };
      }),

    setCompetition: (competition) => setMatch((m) => ({ ...m, competition })),

    setType: (type) => setMatch((m) => ({ ...m, type })),

    setGameLength: (value) =>
      setMatch((m) => {
        const n = Math.round(Number(value) || 0);
        return { ...m, gameLength: Math.max(0, Math.min(200, n)) };
      }),

    setPeriodsUsed: (value) =>
      setMatch((m) => {
        const n = Math.round(Number(value) || 0);
        return { ...m, periodsUsed: Math.max(0, Math.min(8, n)) };
      }),

    // Tapping a period cycles grey -> green -> red -> grey.
    cyclePeriod: (name, index) =>
      setMatch((m) => ({
        ...m,
        players: m.players.map((p) =>
          p.name === name
            ? { ...p, periods: p.periods.map((s, i) => (i === index ? (s + 1) % 3 : s)) }
            : p
        ),
      })),

    clearPeriods: (name) =>
      setMatch((m) => ({
        ...m,
        players: m.players.map((p) =>
          p.name === name ? { ...p, periods: p.periods.map(() => PERIOD_UNSET) } : p
        ),
      })),

    addPlayer: (rawName) =>
      setMatch((m) => {
        const name = (rawName || '').trim();
        if (!name) return m;
        if (m.players.some((p) => p.name.toLowerCase() === name.toLowerCase())) return m;
        return { ...m, players: [...m.players, makePlayer(name)] };
      }),

    removePlayer: (name) =>
      setMatch((m) => ({ ...m, players: m.players.filter((p) => p.name !== name) })),

    // The player's full name, typed on the Players tab's Edit screen and shown
    // at the top of their individual season screen. Purely a display label —
    // the squad identifier (`name`) everywhere else stays untouched.
    setPlayerDisplayName: (name, raw) =>
      setMatch((m) => ({
        ...m,
        players: m.players.map((p) =>
          p.name === name
            ? { ...p, displayName: typeof raw === 'string' ? raw : '' }
            : p
        ),
      })),

    // The player's squad number, typed on the Squad tab. Free text like
    // the full name — it carries no behaviour, it just follows the
    // player wherever the roster is shown, and a match reset keeps it.
    setPlayerSquadNumber: (name, raw) =>
      setMatch((m) => ({
        ...m,
        players: m.players.map((p) =>
          p.name === name
            ? { ...p, squadNumber: typeof raw === 'string' ? raw : '' }
            : p
        ),
      })),

    // Drag-to-re-sort on the squad screen: lift a player out of one slot and
    // drop them into another. Everything that reads the squad order — the goal
    // and substitution pickers, the saved match — follows it.
    movePlayer: (from, to) =>
      setMatch((m) => {
        const players = [...m.players];
        const last = players.length - 1;
        if (from === to || from < 0 || to < 0 || from > last || to > last) return m;
        const [moved] = players.splice(from, 1);
        players.splice(to, 0, moved);
        return { ...m, players };
      }),

    bump: (name, field, delta) =>
      setMatch((m) => ({
        ...m,
        players: m.players.map((p) =>
          p.name === name ? { ...p, [field]: Math.max(0, p[field] + delta) } : p
        ),
      })),

    addGoal: ({ minute, scorer, assist, notes }) =>
      setMatch((m) => ({
        ...m,
        goalTimes: [
          ...m.goalTimes,
          { id: crypto.randomUUID(), minute, scorer, assist, notes },
        ],
        players: m.players.map((p) => {
          let next = p;
          if (p.name === scorer) next = { ...next, goals: next.goals + 1 };
          if (p.name === assist) next = { ...next, assists: next.assists + 1 };
          return next;
        }),
      })),

    removeGoal: (id) =>
      setMatch((m) => {
        const goal = m.goalTimes.find((g) => g.id === id);
        if (!goal) return m;
        return {
          ...m,
          goalTimes: m.goalTimes.filter((g) => g.id !== id),
          players: m.players.map((p) => {
            let next = p;
            if (p.name === goal.scorer) next = { ...next, goals: Math.max(0, next.goals - 1) };
            if (p.name === goal.assist) next = { ...next, assists: Math.max(0, next.assists - 1) };
            return next;
          }),
        };
      }),

    // Edit a logged goal in place — the scorer/assist tallies move with it,
    // so player counters stay in step with the log.
    updateGoal: (id, patch) =>
      setMatch((m) => {
        const goal = m.goalTimes.find((g) => g.id === id);
        if (!goal) return m;
        const next = { ...goal, ...patch };
        return {
          ...m,
          goalTimes: m.goalTimes.map((g) => (g.id === id ? next : g)),
          players: m.players.map((p) => {
            let n = p;
            const adjust = (name, field, delta) => {
              if (p.name === name) n = { ...n, [field]: Math.max(0, n[field] + delta) };
            };
            adjust(goal.scorer, 'goals', -1);
            adjust(goal.assist, 'assists', -1);
            adjust(next.scorer, 'goals', +1);
            adjust(next.assist, 'assists', +1);
            return n;
          }),
        };
      }),

    addSub: ({ minute, on, off, notes }) =>
      setMatch((m) => ({
        ...m,
        subs: [...m.subs, { id: crypto.randomUUID(), minute, on, off, notes }],
      })),

    removeSub: (id) => setMatch((m) => ({ ...m, subs: m.subs.filter((s) => s.id !== id) })),

    updateSub: (id, patch) =>
      setMatch((m) => ({
        ...m,
        subs: m.subs.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      })),

    // Keep whatever squad the user has built up — the names and the full
    // names and squad numbers typed on the Squad tab's Edit screen — and
    // clear everything else. The Squad tab is constant: a match reset
    // never touches it.
    resetMatch: () =>
      setMatch((m) => ({
        ...makeMatch(),
        players: m.players.map((p) => ({
          ...makePlayer(p.name),
          displayName: typeof p.displayName === 'string' ? p.displayName : '',
          squadNumber: typeof p.squadNumber === 'string' ? p.squadNumber : '',
        })),
      })),

    startClock: () =>
      setMatch((m) =>
        m.clock.running
          ? m
          : {
              ...m,
              clock: { ...m.clock, running: true, stopped: false, startedAt: Date.now() },
            }
      ),

    pauseClock: () =>
      setMatch((m) =>
        m.clock.running
          ? {
              ...m,
              clock: {
                ...m.clock,
                running: false,
                startedAt: null,
                elapsedMs: sessionMs(m.clock),
              },
            }
          : m
      ),

    // Stop ends the run: the time is kept and the clock reads Full Time.
    stopClock: () =>
      setMatch((m) =>
        m.clock.running || !m.clock.stopped
          ? {
              ...m,
              clock: {
                ...m.clock,
                running: false,
                stopped: true,
                startedAt: null,
                elapsedMs: sessionMs(m.clock),
              },
            }
          : m
      ),

    resetClock: () => setMatch((m) => ({ ...m, clock: makeClock() })),

    // The minute the clock counts on from — 0 is kick-off. The clock jumps to
    // that minute now; everything timed so far is banked into the running
    // total, so several stop-and-restart segments still add up to one figure.
    setClockStart: (minutes) =>
      setMatch((m) => {
        const chosen = Math.max(0, Math.min(120, Math.round(Number(minutes) || 0)));
        return {
          ...m,
          clock: {
            ...makeClock(),
            offsetMs: chosen * 60000,
            timedMs: totalTimedMs(m.clock),
          },
        };
      }),

    // Write the current match into history. Re-saving a match that came from
    // history updates that record rather than creating a second copy.
    saveCurrentMatch: () => {
      const id = match.savedId || crypto.randomUUID();
      const savedAt = new Date().toISOString();
      const snapshot = JSON.parse(
        JSON.stringify({ ...match, clock: freezeClock(match.clock), savedId: id })
      );
      setSavedMatches((list) =>
        list.some((r) => r.id === id)
          ? list.map((r) =>
              r.id === id
                ? { id, savedAt, seasonId: r.seasonId || currentSeasonId, match: snapshot }
                : r
            )
          : [
              { id, savedAt, seasonId: currentSeasonId, match: snapshot },
              ...list,
            ]
      );
      setMatch((m) => ({ ...m, savedId: id }));
      return id;
    },

    deleteSavedMatch: (id) => {
      setSavedMatches((list) => list.filter((r) => r.id !== id));
      setMatch((m) => (m.savedId === id ? { ...m, savedId: null } : m));
      // A deleted match can no longer be the Home fixture or the open detail.
      setHomeViewId((v) => (v === id ? null : v));
      setSavedOpenId((v) => (v === id ? null : v));
    },

    // Patch a saved record in place — small corrections (periods used, say)
    // without pulling the whole match back out of history.
    updateSavedMatch: (id, patch) =>
      setSavedMatches((list) =>
        list.map((r) =>
          r.id === id
            ? { ...r, match: normalise({ ...r.match, ...patch }) }
            : r
        )
      ),

    // Bring a saved match back as the live match, so it can be edited again.
    // The squad's full names and squad numbers are reconciled with the roster
    // on the phone now, so opening an older match never wipes them.
    restoreSavedMatch: (id) => {
      const record = savedMatches.find((r) => r.id === id);
      if (!record) return;
      setMatch((m) => {
        const next = normalise(record.match);
        return {
          ...next,
          players: reconcileSquad(next.players, m.players),
          savedId: id,
        };
      });
    },

    // Bulk import from the simplified CSV routine: every match lands in
    // history as its own saved record, filed under the current season. The
    // live match on the phone now is never touched.
    importMatchesAsSaved: (incoming) => {
      const list = Array.isArray(incoming) ? incoming : [incoming];
      const records = list
        .filter(Boolean)
        .map((m) => ({
          id: crypto.randomUUID(),
          savedAt: new Date().toISOString(),
          seasonId: currentSeasonId,
          match: JSON.parse(JSON.stringify({ ...normalise(m), savedId: null })),
        }));
      if (records.length) setSavedMatches((old) => [...records, ...old]);
      return records.length;
    },

    // A full round trip of the full-match export: everything — fixture, squad,
    // clock, goals and substitutions — is replaced by the imported match,
    // which comes in unsaved so saving files it as a new record. The roster's
    // full names and squad numbers are reconciled with the squad on the phone
    // now, so an import never wipes them.
    importMatch: (incoming) =>
      setMatch((m) => {
        const next = normalise(incoming);
        return {
          ...next,
          players: reconcileSquad(next.players, m.players),
          savedId: null,
        };
      }),

    // A full backup brought in as an addition: seasons, history records and
    // training sessions the phone doesn't already have are added; what is
    // here is never overwritten — the match in progress and the settings
    // (held by the caller's context) stay untouched. A record whose season
    // the backup doesn't carry lands in the season that is current now.
    mergeFullBackup: (backup) => {
      const b = backup && typeof backup === 'object' ? backup : {};
      const incomingSeasons = (Array.isArray(b.seasons) ? b.seasons : []).filter(
        (s) =>
          s &&
          typeof s.id === 'string' &&
          s.id &&
          !seasons.some((cur) => cur.id === s.id)
      );
      const allSeasons = [...seasons, ...incomingSeasons];
      const knownSeason = new Set(allSeasons.map((s) => s.id));
      const incomingRecords = (Array.isArray(b.history) ? b.history : [])
        .filter(
          (r) =>
            r &&
            typeof r.id === 'string' &&
            r.id &&
            r.match &&
            !savedMatches.some((cur) => cur.id === r.id)
        )
        .map((r) => ({
          id: r.id,
          savedAt: typeof r.savedAt === 'string' ? r.savedAt : new Date().toISOString(),
          seasonId: knownSeason.has(r.seasonId) ? r.seasonId : currentSeasonId,
          match: normalise(r.match),
        }));
      setSeasons(allSeasons);
      if (incomingRecords.length) {
        setSavedMatches((old) => [...incomingRecords, ...old]);
      }
      importTrainingSessions(b.training);
    },

    // A full backup restoring the phone exactly: seasons, history, training
    // and the match in progress are all replaced by what the backup holds,
    // and the season that is current becomes the backup's. The look (theme,
    // accent, team name, wallpapers) is applied by the caller, which holds
    // the settings context. The roster is NOT reconciled — a restore is
    // meant to make the phone exactly what the backup was.
    restoreFullBackup: (backup) => {
      const b = backup && typeof backup === 'object' ? backup : {};
      const list =
        Array.isArray(b.seasons) && b.seasons.length
          ? b.seasons
          : [makeSeason('Default Season')];
      const currentId = list.some((s) => s.id === b.currentId)
        ? b.currentId
        : list[0].id;
      setSeasons(list);
      setCurrentSeasonId(currentId);
      setSavedMatches(
        (Array.isArray(b.history) ? b.history : [])
          .filter((r) => r && typeof r.id === 'string' && r.match)
          .map((r) => ({
            id: r.id,
            savedAt: typeof r.savedAt === 'string' ? r.savedAt : new Date().toISOString(),
            seasonId: list.some((s) => s.id === r.seasonId) ? r.seasonId : currentId,
            match: normalise(r.match),
          }))
      );
      setTrainingSessions(Array.isArray(b.training) ? normaliseTraining(b.training) : []);
      setMatch(() => ({ ...normalise(b.match), savedId: null }));
      // Nothing on the phone can still point at a record that is gone.
      setHomeViewId(null);
      setSavedOpenId(null);
    },
  };

  return <MatchContext.Provider value={value}>{children}</MatchContext.Provider>;
}

/// "Sat 14 Sep 2025" from a YYYY-MM-DD string.
export function formatDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return iso;
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/// "14 Sep, 19:30" for a saved-at timestamp.
export function formatSavedAt(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// --- Player of the match -----------------------------------------------------
// The POTM field stores one string: a single name, several names joined with
// ", " when the award is shared, or POTM_ALL for the whole squad. potmList
// splits it into names; potmIncludes answers whether one player is in it.
export function potmList(potm) {
  const v = typeof potm === 'string' ? potm.trim() : '';
  if (!v) return [];
  return v.split(',').map((s) => s.trim()).filter(Boolean);
}

export function potmIncludes(potm, playerName, match) {
  const names = potmList(potm);
  if (names[0] === POTM_ALL) {
    // "All" covers only the players available for the match — starting or on
    // the bench — once the caller supplies the match to read the grid from.
    if (playerName === POTM_ALL) return true;
    return match ? potmAvailableNames(match).includes(playerName) : true;
  }
  return names.includes(playerName);
}

// The players a whole-squad "All" award covers: everyone available for the
// match — a start (green Period 1) or a seat on the bench (red). When the
// squad grid was never marked there is no availability data, so the whole
// squad list is covered, as it always was.
export function potmAvailableNames(match) {
  const players =
    match && Array.isArray(match.players) ? match.players : [];
  const marked = players.some(
    (p) => Array.isArray(p.periods) && p.periods.some((s) => s !== PERIOD_UNSET)
  );
  if (!marked) return players.map((p) => p.name);
  return players
    .filter((p) => {
      const first = Array.isArray(p.periods) ? p.periods[0] : PERIOD_UNSET;
      return first === PERIOD_GREEN || first === PERIOD_RED;
    })
    .map((p) => p.name);
}

// Order key for a saved match's date played: ISO dates parse directly; a
// dd/mm/yyyy fallback keeps older records ordering correctly too. Undated
// matches sit last, so they are never picked as a season's oldest games.
function matchDateKey(date) {
  if (typeof date !== 'string' || !date.trim()) return Infinity;
  const t = new Date(date).getTime();
  if (!Number.isNaN(t)) return t;
  const parts = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(date.trim());
  if (!parts) return Infinity;
  const year =
    parts[3].length === 2 ? 2000 + Number(parts[3]) : Number(parts[3]);
  return new Date(year, Number(parts[2]) - 1, Number(parts[1])).getTime();
}

// --- Season totals -----------------------------------------------------------
// Per-player roll-up across every saved match in a season. A green Period 1
// mark is a start, red is on the bench (still a game played), and no colour
// is not available. A match whose squad grid was never marked carries no
// appearance data, so it is left out of the played/started/not-available and
// minutes counts — goals logged in it still count. Percentage played is the
// player's minutes against the match time of only the matches they were
// available for (started or benched), not every match in the season.
//
// Minutes can carry a reliability cutoff and imported percentages, passed in
// as options:
//
//  - cutoff: how many of the season's oldest games (date played order) have
//    minutes the app counted wrongly. Those games drop out of the running
//    minutes and % entirely — for every player — but their match time is
//    tallied aside per player so an imported percentage can be turned back
//    into minutes.
//  - cutoffRecords: the full, unfiltered season list the cutoff count is
//    taken over, so a division filter doesn't change which games the count
//    covers. Left out, the records themselves are used.
//  - overrides: name -> { games, pct } from the coach's spreadsheet, where
//    pct is the player's true minutes as a share of their match time across
//    the excluded games. Those minutes are folded back in, so only players
//    the spreadsheet covers get their excluded games counted; everyone else
//    simply has those games discounted.
export function computeSeasonStats(records, options = {}) {
  const cutoffCount = Math.max(0, Math.round(Number(options.cutoff) || 0));
  const overrides =
    options.overrides &&
    typeof options.overrides === 'object' &&
    !Array.isArray(options.overrides)
      ? options.overrides
      : {};

  // The season's oldest games, by date played. ISO dates parse directly; a
  // dd/mm/yyyy fallback keeps older records ordering correctly too, and
  // undated matches sit last so they are never picked as the oldest.
  const cutoffIds = new Set();
  if (cutoffCount > 0) {
    (Array.isArray(options.cutoffRecords) && options.cutoffRecords.length
      ? options.cutoffRecords
      : Array.isArray(records)
        ? records
        : []
    )
      .filter((r) => r && r.match)
      .sort(
        (a, b) => matchDateKey(a.match.date) - matchDateKey(b.match.date)
      )
      .slice(0, cutoffCount)
      .forEach((r) => cutoffIds.add(r.id));
  }

  const blank = () => ({
    played: 0,
    starts: 0,
    notAvailable: 0,
    goals: 0,
    assists: 0,
    potm: 0,
    minutes: 0,
    teamMinutes: 0,
    // Match time from the excluded games this player was available for —
    // the denominator an imported percentage is applied against.
    cutoffTeamMinutes: 0,
  });

  const totals = new Map();
  const order = [];
  const ensure = (name) => {
    let t = totals.get(name);
    if (!t) {
      t = blank();
      totals.set(name, t);
      order.push(name);
    }
    return t;
  };

  let matchesCounted = 0;
  // Match time across the excluded games and how many of them carry one —
  // the average stands in for a player the squad grids never marked there.
  let cutoffLengthSum = 0;
  let cutoffTimed = 0;

  (Array.isArray(records) ? records : []).forEach((record) => {
    const match = record && record.match;
    if (!match) return;
    const players = Array.isArray(match.players) ? match.players : [];
    const excluded = cutoffIds.has(record.id);

    players.forEach((p) => ensure(p.name));
    players.forEach((p) => {
      const t = totals.get(p.name);
      t.goals += Number.isFinite(p.goals) ? p.goals : 0;
      t.assists += Number.isFinite(p.assists) ? p.assists : 0;
    });

    // Player-of-the-match awards count for every match in the season — even
    // one whose squad grid was never marked. A shared award credits every
    // name in the list; "All" credits only the players available for the
    // match — starting or benched (the whole squad list when the grid was
    // never marked). A POTM name that doesn't sit in the squad list still
    // keeps its award (and gains its own row).
    const potmNames = potmList(match.potm);
    if (potmNames[0] === POTM_ALL) {
      potmAvailableNames(match).forEach((name) => {
        ensure(name).potm += 1;
      });
    } else {
      potmNames.forEach((name) => ensure(name).potm += 1);
    }

    const gridUsed = players.some(
      (p) => Array.isArray(p.periods) && p.periods.some((s) => s !== PERIOD_UNSET)
    );
    if (!gridUsed) return;

    matchesCounted += 1;

    players.forEach((p) => {
      const t = totals.get(p.name);
      const first = Array.isArray(p.periods) ? p.periods[0] : PERIOD_UNSET;
      if (first === PERIOD_GREEN) {
        t.played += 1;
        t.starts += 1;
      } else if (first === PERIOD_RED) {
        t.played += 1;
      } else {
        t.notAvailable += 1;
      }
    });

    const timedMs = clockTotalMs(match.clock);
    const matchMinutes =
      timedMs >= 60000
        ? Math.floor(timedMs / 60000)
        : Number.isFinite(match.gameLength) && match.gameLength > 0
          ? match.gameLength
          : 0;
    if (matchMinutes > 0) {
      if (excluded) {
        cutoffLengthSum += matchMinutes;
        cutoffTimed += 1;
      }
      const { minutes } = computePlayerMinutes(match);
      players.forEach((p) => {
        const t = totals.get(p.name);
        const first = Array.isArray(p.periods) ? p.periods[0] : PERIOD_UNSET;
        if (excluded) {
          // An excluded game adds nothing to the running totals — but its
          // match time is kept aside for the imported percentages.
          if (first !== PERIOD_UNSET) t.cutoffTeamMinutes += matchMinutes;
        } else {
          t.minutes += minutes.get(p.name) || 0;
          // The percentage denominator counts only the matches this player was
          // available for — started or benched — not every match logged.
          if (first !== PERIOD_UNSET) t.teamMinutes += matchMinutes;
        }
      });
    }
  });

  const avgCutoffLength = cutoffTimed > 0 ? cutoffLengthSum / cutoffTimed : 0;

  const players = order.map((name) => {
    const t = totals.get(name);
    let minutes = t.minutes;
    let denominator = t.teamMinutes;
    if (cutoffCount > 0) {
      const override = overrides[name];
      const pct = Number(override && override.pct);
      if (Number.isFinite(pct) && pct >= 0 && pct <= 100) {
        // The player's match time across the excluded games: the app's own
        // tally when their squad grids were marked there, otherwise the
        // spreadsheet's games count against the average excluded game length.
        const base =
          t.cutoffTeamMinutes > 0
            ? t.cutoffTeamMinutes
            : Math.max(0, Math.round(Number(override && override.games) || 0)) *
              avgCutoffLength;
        minutes += Math.round((pct / 100) * base);
        denominator += base;
      }
    }
    const percentage =
      denominator > 0 ? Math.round((100 * minutes) / denominator) : null;
    return { name, ...t, minutes, percentage };
  });
  return { players, matchesCounted };
}

// --- Team totals --------------------------------------------------------------
// The season's results rolled up into one section per match type from the
// Match Info screen — League first, then the cups. "Home or Away" and "Result"
// are read together: the result is written home side first, so 3-1 at home and
// 1-3 away are both wins for the coach's team.
//
// A result that cannot be read ("", "3", "Postponed") still counts as a match
// played, but adds nothing to the wins, draws, losses or goals. A match with no
// Home or Away is read as a home game, and one with no Type falls into its own
// "No Type" section after the listed ones.
export function parseResultScore(result) {
  const m = /^\s*(\d+)\s*[-–—:]\s*(\d+)\s*$/.exec(
    typeof result === 'string' ? result : ''
  );
  return m ? { home: Number(m[1]), away: Number(m[2]) } : null;
}

export function computeTeamStats(records, types) {
  const sections = [];
  const byType = new Map();
  const add = (label) => {
    const section = {
      key: label.toLowerCase(),
      label,
      matches: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      difference: 0,
      unread: 0,
    };
    byType.set(section.key, section);
    sections.push(section);
    return section;
  };

  // The match types from Settings, in their own order, as listed even when the
  // season has no game in them yet.
  const listed = [];
  (Array.isArray(types) ? types : []).forEach((t) => {
    const label = typeof t === 'string' ? t.trim() : '';
    if (!label) return;
    const key = label.toLowerCase();
    if (listed.includes(key)) return;
    listed.push(key);
    add(label);
  });

  const typeOf = (match) =>
    match && typeof match.type === 'string' ? match.type.trim() : '';
  const keyOf = (match) => typeOf(match).toLowerCase() || '__none';

  // Types a match carries that Settings does not list — alphabetically, then
  // the untyped games last, in their own section.
  const extras = new Map();
  let untyped = false;
  (Array.isArray(records) ? records : []).forEach((r) => {
    const match = r && r.match;
    if (!match) return;
    const label = typeOf(match);
    if (!label) {
      untyped = true;
      return;
    }
    const key = keyOf(match);
    if (listed.includes(key) || extras.has(key)) return;
    extras.set(key, label);
  });
  [...extras.keys()]
    .sort((a, b) => extras.get(a).localeCompare(extras.get(b)))
    .forEach((k) => add(extras.get(k)));
  if (untyped) add('No Type');

  (Array.isArray(records) ? records : []).forEach((r) => {
    const match = r && r.match;
    if (!match) return;
    const section = byType.get(keyOf(match));
    if (!section) return;

    section.matches += 1;
    const score = parseResultScore(match.result);
    if (!score) {
      section.unread += 1;
      return;
    }
    const atHome = match.homeAway !== 'Away';
    const goalsFor = atHome ? score.home : score.away;
    const goalsAgainst = atHome ? score.away : score.home;
    section.goalsFor += goalsFor;
    section.goalsAgainst += goalsAgainst;
    if (goalsFor > goalsAgainst) section.wins += 1;
    else if (goalsFor < goalsAgainst) section.losses += 1;
    else section.draws += 1;
  });

  sections.forEach((s) => {
    s.difference = s.goalsFor - s.goalsAgainst;
  });

  // Only the competitions the season actually has games in appear — a section
  // with nothing played is left out — and the Total folds every game of the
  // ones that do into a single line above them.
  const played = sections.filter((s) => s.matches > 0);
  if (!played.length) return [];

  const total = {
    key: '__total',
    label: 'Total',
    matches: 0,
    wins: 0,
    draws: 0,
    losses: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    difference: 0,
    unread: 0,
  };
  played.forEach((s) => {
    total.matches += s.matches;
    total.wins += s.wins;
    total.draws += s.draws;
    total.losses += s.losses;
    total.goalsFor += s.goalsFor;
    total.goalsAgainst += s.goalsAgainst;
    total.unread += s.unread;
  });
  total.difference = total.goalsFor - total.goalsAgainst;

  return [total, ...played];
}
