import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { SEED_PACKS } from "./seed-packs";
import { HIGH_FREQ_VOCAB_BANK, type VocabWord } from "./vocab-bank";
import { scheduleFsrs } from "./fsrs";
import { ensurePackRichContent } from "./pack-enrichment";
import type {
  AppSettings,
  CefrLevel,
  CheckinDay,
  DailyProgress,
  DailyVocabSession,
  DailyVocabWordState,
  FsrsRating,
  ListeningState,
  PackContent,
  ReadingState,
  RefreshableSection,
  SpeakingState,
  SrsCard,
  StudyHistoryItem,
  ThemePack,
  WritingState,
} from "./types";

declare global {
  // eslint-disable-next-line no-var
  var __languageCourseDb: DatabaseSync | undefined;
  // eslint-disable-next-line no-var
  var __languageCourseDbPath: string | undefined;
}

function resolveDbPath(): string {
  if (process.env.LANGUAGE_COURSE_DB_PATH) {
    return process.env.LANGUAGE_COURSE_DB_PATH;
  }
  return path.join(process.cwd(), "data", "language-course.db");
}

export function getLocalDateStr(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function resetDbConnection(): void {
  if (globalThis.__languageCourseDb) {
    try {
      globalThis.__languageCourseDb.close();
    } catch {
      // ignore close errors
    }
    globalThis.__languageCourseDb = undefined;
    globalThis.__languageCourseDbPath = undefined;
  }
}

export function getDb(): DatabaseSync {
  const targetPath = resolveDbPath();
  if (globalThis.__languageCourseDb && globalThis.__languageCourseDbPath === targetPath) {
    return globalThis.__languageCourseDb;
  }
  if (globalThis.__languageCourseDb) {
    resetDbConnection();
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const db = new DatabaseSync(targetPath);
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  initSchema(db);
  seedPacksIfNeeded(db);
  globalThis.__languageCourseDb = db;
  globalThis.__languageCourseDbPath = targetPath;
  return db;
}

function ensureColumn(db: DatabaseSync, table: string, column: string, definition: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
  }
}

function initSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS packs (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      title_zh TEXT NOT NULL,
      category TEXT NOT NULL,
      level TEXT NOT NULL,
      duration_min INTEGER DEFAULT 24,
      summary TEXT NOT NULL,
      context_note TEXT NOT NULL,
      is_seed INTEGER DEFAULT 0,
      is_customized INTEGER DEFAULT 0,
      sort_order INTEGER DEFAULT 100,
      content_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      pack_id TEXT NOT NULL,
      listening_done INTEGER DEFAULT 0,
      reading_done INTEGER DEFAULT 0,
      expressions_done INTEGER DEFAULT 0,
      speaking_done INTEGER DEFAULT 0,
      writing_done INTEGER DEFAULT 0,
      review_done INTEGER DEFAULT 0,
      quiet_mode INTEGER DEFAULT 0,
      checked_in INTEGER DEFAULT 0,
      minutes_spent INTEGER DEFAULT 0,
      listening_state_json TEXT,
      reading_state_json TEXT,
      speaking_state_json TEXT,
      writing_state_json TEXT,
      updated_at TEXT NOT NULL,
      UNIQUE(date, pack_id)
    );

    CREATE TABLE IF NOT EXISTS checkins (
      date TEXT PRIMARY KEY,
      pack_id TEXT,
      completed_steps INTEGER DEFAULT 0,
      minutes_spent INTEGER DEFAULT 0,
      quiet_mode INTEGER DEFAULT 0,
      used_freeze INTEGER DEFAULT 0,
      listening_score INTEGER DEFAULT 0,
      reading_score INTEGER DEFAULT 0,
      speaking_score INTEGER DEFAULT 0,
      writing_score INTEGER DEFAULT 0,
      review_count INTEGER DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS srs_cards (
      id TEXT PRIMARY KEY,
      front TEXT NOT NULL,
      back TEXT NOT NULL,
      example_en TEXT DEFAULT '',
      example_zh TEXT DEFAULT '',
      note TEXT DEFAULT '',
      card_type TEXT DEFAULT 'expression',
      source_pack_id TEXT DEFAULT '',
      source_pack_title TEXT DEFAULT '',
      state INTEGER DEFAULT 0,
      due TEXT NOT NULL,
      stability REAL DEFAULT 0,
      difficulty REAL DEFAULT 5.0,
      elapsed_days INTEGER DEFAULT 0,
      scheduled_days INTEGER DEFAULT 0,
      reps INTEGER DEFAULT 0,
      lapses INTEGER DEFAULT 0,
      last_review TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS review_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      card_id TEXT NOT NULL,
      rating INTEGER NOT NULL,
      reviewed_at TEXT NOT NULL,
      date TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_vocab (
      date TEXT PRIMARY KEY,
      words_json TEXT NOT NULL,
      completed_count INTEGER DEFAULT 0,
      done INTEGER DEFAULT 0,
      updated_at TEXT NOT NULL
    );
  `);

  // Safe forward-migrations for existing databases
  ensureColumn(db, "packs", "is_customized", "INTEGER DEFAULT 0");
  ensureColumn(db, "daily_progress", "reading_done", "INTEGER DEFAULT 0");
  ensureColumn(db, "daily_progress", "reading_state_json", "TEXT");
  ensureColumn(db, "checkins", "reading_score", "INTEGER DEFAULT 0");
}

function seedPacksIfNeeded(db: DatabaseSync) {
  const now = new Date().toISOString();
  const upsert = db.prepare(`
    INSERT INTO packs (
      id, slug, title, title_zh, category, level, duration_min,
      summary, context_note, is_seed, is_customized, sort_order, content_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      title_zh = excluded.title_zh,
      category = excluded.category,
      level = excluded.level,
      duration_min = excluded.duration_min,
      summary = excluded.summary,
      context_note = excluded.context_note,
      sort_order = excluded.sort_order,
      content_json = excluded.content_json
    WHERE packs.is_seed = 1 AND COALESCE(packs.is_customized, 0) = 0
  `);

  for (const pack of SEED_PACKS) {
    upsert.run(
      pack.id,
      pack.slug,
      pack.title,
      pack.titleZh,
      pack.category,
      pack.level,
      pack.durationMin,
      pack.summary,
      pack.contextNote,
      1,
      pack.sortOrder,
      JSON.stringify(pack.content),
      now
    );
  }
}

function rowToPack(row: Record<string, unknown>): ThemePack {
  const pack: ThemePack = {
    id: String(row.id),
    slug: String(row.slug),
    title: String(row.title),
    titleZh: String(row.title_zh),
    category: row.category as ThemePack["category"],
    level: row.level as ThemePack["level"],
    durationMin: Number(row.duration_min ?? 24),
    summary: String(row.summary),
    contextNote: String(row.context_note),
    isSeed: Boolean(row.is_seed),
    isCustomized: Boolean(row.is_customized),
    sortOrder: Number(row.sort_order ?? 100),
    content: JSON.parse(String(row.content_json)) as PackContent,
    createdAt: String(row.created_at),
  };
  return ensurePackRichContent(pack);
}

export function listPacks(): ThemePack[] {
  const db = getDb();
  const rows = db
    .prepare("SELECT * FROM packs ORDER BY is_seed ASC, sort_order ASC, created_at DESC")
    .all() as Record<string, unknown>[];
  return rows.map(rowToPack);
}

export function getPackById(id: string): ThemePack | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM packs WHERE id = ? OR slug = ?").get(id, id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToPack(row) : null;
}

export function saveCustomPack(
  pack: Omit<ThemePack, "id" | "slug" | "createdAt" | "isSeed" | "sortOrder">
): ThemePack {
  const db = getDb();
  const id = `custom-${crypto.randomUUID().slice(0, 8)}`;
  const slug =
    (pack.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 42) || "custom-pack") +
    "-" +
    id.slice(-4);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO packs (
      id, slug, title, title_zh, category, level, duration_min,
      summary, context_note, is_seed, is_customized, sort_order, content_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, ?, ?)
  `).run(
    id,
    slug,
    pack.title,
    pack.titleZh,
    pack.category,
    pack.level,
    pack.durationMin,
    pack.summary,
    pack.contextNote,
    JSON.stringify(pack.content),
    now
  );

  return getPackById(id)!;
}

export function updatePackSection(
  packId: string,
  section: RefreshableSection,
  sectionData: PackContent[RefreshableSection],
  dateStr = getLocalDateStr()
): { pack: ThemePack; progress: DailyProgress } {
  const db = getDb();
  const existing = getPackById(packId);
  if (!existing) {
    throw new Error("Pack not found");
  }

  const nextContent: PackContent = {
    ...existing.content,
    [section]: sectionData,
  };

  db.prepare(
    "UPDATE packs SET content_json = ?, is_customized = 1 WHERE id = ?"
  ).run(JSON.stringify(nextContent), existing.id);

  const updatedPack = getPackById(existing.id)!;

  // Reset only the refreshed section's in-progress state while preserving all other steps
  const currentProgress = getOrCreateDailyProgress(existing.id, dateStr);
  let patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">> = {};
  if (section === "listening") {
    patch = { listeningDone: false, listeningState: defaultListeningState() };
  } else if (section === "reading") {
    patch = { readingDone: false, readingState: defaultReadingState() };
  } else if (section === "expressions") {
    patch = { expressionsDone: false };
  } else if (section === "speaking") {
    patch = { speakingDone: false, speakingState: defaultSpeakingState(updatedPack) };
  } else if (section === "writing") {
    patch = { writingDone: false, writingState: defaultWritingState() };
  }

  const updatedProgress = updateDailyProgress(existing.id, patch, dateStr);
  // Preserve previous checkedIn status if already checked in today
  if (currentProgress.checkedIn && !updatedProgress.checkedIn) {
    return {
      pack: updatedPack,
      progress: updateDailyProgress(existing.id, { checkedIn: true }, dateStr),
    };
  }
  return { pack: updatedPack, progress: updatedProgress };
}

export function hasUserActivityToday(dateStr = getLocalDateStr()): boolean {
  const db = getDb();
  const row = db
    .prepare(
      `SELECT id FROM daily_progress
       WHERE date = ? AND (
         listening_done = 1 OR reading_done = 1 OR expressions_done = 1 OR
         speaking_done = 1 OR writing_done = 1 OR review_done = 1 OR
         checked_in = 1 OR minutes_spent > 0
       ) LIMIT 1`
    )
    .get(dateStr);
  return Boolean(row);
}

export function getRecommendedTodayPack(dateStr = getLocalDateStr()): ThemePack {
  const db = getDb();
  // 1. If user already started or selected a pack today, return that one
  const todayProg = db
    .prepare("SELECT pack_id FROM daily_progress WHERE date = ? ORDER BY updated_at DESC LIMIT 1")
    .get(dateStr) as { pack_id: string } | undefined;
  if (todayProg) {
    const found = getPackById(todayProg.pack_id);
    if (found) return found;
  }

  // 2. Otherwise pick the first uncompleted pack (prefer custom packs generated today, then seed order)
  const completedRows = db
    .prepare("SELECT DISTINCT pack_id FROM daily_progress WHERE checked_in = 1")
    .all() as { pack_id: string }[];
  const completedSet = new Set(completedRows.map((r) => r.pack_id));

  const all = listPacks();
  const orderedForDaily = [...all].sort((a, b) => {
    const aTodayCustom = !a.isSeed && a.createdAt.startsWith(dateStr);
    const bTodayCustom = !b.isSeed && b.createdAt.startsWith(dateStr);
    if (aTodayCustom !== bTodayCustom) return aTodayCustom ? -1 : 1;
    if (a.isSeed !== b.isSeed) return a.isSeed ? -1 : 1;
    if (a.isSeed && b.isSeed) return a.sortOrder - b.sortOrder;
    return b.createdAt.localeCompare(a.createdAt);
  });
  const nextUnfinished = orderedForDaily.find((p) => !completedSet.has(p.id));
  if (nextUnfinished) return nextUnfinished;

  const dayIndex = Math.floor(Date.now() / (24 * 60 * 60 * 1000)) % orderedForDaily.length;
  return orderedForDaily[dayIndex];
}

function defaultListeningState(): ListeningState {
  return { step: 1, answers: {}, dictationInputs: {}, dictationChecked: false, score: 0 };
}

function defaultReadingState(): ReadingState {
  return { answers: {}, paragraphsRead: [], showTranslation: false, score: 0 };
}

function defaultSpeakingState(pack: ThemePack): SpeakingState {
  return {
    shadowCompleted: {},
    messages: [
      {
        role: "assistant",
        content: pack.content.speaking.roleplay.openingLine,
        zhHint: pack.content.speaking.roleplay.openingZh,
      },
    ],
  };
}

function defaultWritingState(): WritingState {
  return { draft: "", warmupInputs: {} };
}

export function getOrCreateDailyProgress(packId: string, dateStr = getLocalDateStr()): DailyProgress {
  const db = getDb();
  const pack = getPackById(packId) ?? getRecommendedTodayPack(dateStr);
  const row = db
    .prepare("SELECT * FROM daily_progress WHERE date = ? AND pack_id = ?")
    .get(dateStr, pack.id) as Record<string, unknown> | undefined;

  if (!row) {
    const now = new Date().toISOString();
    const listeningState = defaultListeningState();
    const readingState = defaultReadingState();
    const speakingState = defaultSpeakingState(pack);
    const writingState = defaultWritingState();
    db.prepare(`
      INSERT INTO daily_progress (
        date, pack_id, listening_state_json, reading_state_json, speaking_state_json, writing_state_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      dateStr,
      pack.id,
      JSON.stringify(listeningState),
      JSON.stringify(readingState),
      JSON.stringify(speakingState),
      JSON.stringify(writingState),
      now
    );

    return {
      date: dateStr,
      packId: pack.id,
      listeningDone: false,
      readingDone: false,
      expressionsDone: false,
      speakingDone: false,
      writingDone: false,
      reviewDone: false,
      quietMode: false,
      checkedIn: false,
      minutesSpent: 0,
      listeningState,
      readingState,
      speakingState,
      writingState,
      updatedAt: now,
    };
  }

  return {
    date: String(row.date),
    packId: String(row.pack_id),
    listeningDone: Boolean(row.listening_done),
    readingDone: Boolean(row.reading_done),
    expressionsDone: Boolean(row.expressions_done),
    speakingDone: Boolean(row.speaking_done),
    writingDone: Boolean(row.writing_done),
    reviewDone: Boolean(row.review_done),
    quietMode: Boolean(row.quiet_mode),
    checkedIn: Boolean(row.checked_in),
    minutesSpent: Number(row.minutes_spent ?? 0),
    listeningState: row.listening_state_json
      ? (JSON.parse(String(row.listening_state_json)) as ListeningState)
      : defaultListeningState(),
    readingState: row.reading_state_json
      ? (JSON.parse(String(row.reading_state_json)) as ReadingState)
      : defaultReadingState(),
    speakingState: row.speaking_state_json
      ? (JSON.parse(String(row.speaking_state_json)) as SpeakingState)
      : defaultSpeakingState(pack),
    writingState: row.writing_state_json
      ? (JSON.parse(String(row.writing_state_json)) as WritingState)
      : defaultWritingState(),
    updatedAt: String(row.updated_at),
  };
}

export function updateDailyProgress(
  packId: string,
  patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>,
  dateStr = getLocalDateStr()
): DailyProgress {
  const db = getDb();
  const current = getOrCreateDailyProgress(packId, dateStr);
  const next: DailyProgress = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };

  const coreCount =
    Number(next.listeningDone) +
    Number(next.readingDone) +
    Number(next.expressionsDone) +
    Number(next.speakingDone) +
    Number(next.writingDone) +
    Number(next.reviewDone);

  if (
    !next.checkedIn &&
    ((next.quietMode &&
      (next.listeningDone || next.readingDone) &&
      (next.writingDone || next.expressionsDone)) ||
      coreCount >= 3)
  ) {
    next.checkedIn = true;
  }

  db.prepare(`
    UPDATE daily_progress SET
      listening_done = ?,
      reading_done = ?,
      expressions_done = ?,
      speaking_done = ?,
      writing_done = ?,
      review_done = ?,
      quiet_mode = ?,
      checked_in = ?,
      minutes_spent = ?,
      listening_state_json = ?,
      reading_state_json = ?,
      speaking_state_json = ?,
      writing_state_json = ?,
      updated_at = ?
    WHERE date = ? AND pack_id = ?
  `).run(
    next.listeningDone ? 1 : 0,
    next.readingDone ? 1 : 0,
    next.expressionsDone ? 1 : 0,
    next.speakingDone ? 1 : 0,
    next.writingDone ? 1 : 0,
    next.reviewDone ? 1 : 0,
    next.quietMode ? 1 : 0,
    next.checkedIn ? 1 : 0,
    next.minutesSpent,
    JSON.stringify(next.listeningState),
    JSON.stringify(next.readingState),
    JSON.stringify(next.speakingState),
    JSON.stringify(next.writingState),
    next.updatedAt,
    dateStr,
    current.packId
  );

  syncCheckinForDate(dateStr, next);

  // Auto-sync core expressions into FSRS when expressions step or check-in finishes
  if ((!current.expressionsDone && next.expressionsDone) || (!current.checkedIn && next.checkedIn)) {
    const pack = getPackById(current.packId);
    if (pack) {
      for (const expr of pack.content.expressions) {
        createSrsCard({
          front: expr.phrase,
          back: expr.meaningZh,
          exampleEn: expr.exampleEn,
          exampleZh: expr.exampleZh,
          note: `${expr.nuanceZh} ${expr.chinglishAvoid}`.trim(),
          cardType: "expression",
          sourcePackId: pack.id,
          sourcePackTitle: pack.title,
        });
      }
    }
  }

  return next;
}

export function listStudyHistory(limit = 60): StudyHistoryItem[] {
  const db = getDb();
  const rows = db
    .prepare(`
      SELECT
        dp.*,
        p.title AS pack_title,
        p.title_zh AS pack_title_zh,
        p.category AS pack_category,
        p.level AS pack_level
      FROM daily_progress dp
      JOIN packs p ON p.id = dp.pack_id
      WHERE (
        dp.listening_done = 1 OR dp.reading_done = 1 OR dp.expressions_done = 1 OR
        dp.speaking_done = 1 OR dp.writing_done = 1 OR
        dp.review_done = 1 OR dp.checked_in = 1 OR
        dp.minutes_spent > 0
      )
      ORDER BY dp.date DESC, dp.updated_at DESC
      LIMIT ?
    `)
    .all(limit) as Record<string, unknown>[];

  return rows.map((row) => {
    const listeningDone = Boolean(row.listening_done);
    const readingDone = Boolean(row.reading_done);
    const expressionsDone = Boolean(row.expressions_done);
    const speakingDone = Boolean(row.speaking_done);
    const writingDone = Boolean(row.writing_done);
    const reviewDone = Boolean(row.review_done);
    return {
      id: Number(row.id),
      date: String(row.date),
      packId: String(row.pack_id),
      packTitle: String(row.pack_title),
      packTitleZh: String(row.pack_title_zh),
      packCategory: row.pack_category as StudyHistoryItem["packCategory"],
      packLevel: row.pack_level as StudyHistoryItem["packLevel"],
      completedSteps:
        Number(listeningDone) +
        Number(readingDone) +
        Number(expressionsDone) +
        Number(speakingDone) +
        Number(writingDone) +
        Number(reviewDone),
      checkedIn: Boolean(row.checked_in),
      quietMode: Boolean(row.quiet_mode),
      minutesSpent: Number(row.minutes_spent ?? 0),
      listeningDone,
      readingDone,
      expressionsDone,
      speakingDone,
      writingDone,
      reviewDone,
      listeningState: row.listening_state_json
        ? (JSON.parse(String(row.listening_state_json)) as ListeningState)
        : defaultListeningState(),
      readingState: row.reading_state_json
        ? (JSON.parse(String(row.reading_state_json)) as ReadingState)
        : defaultReadingState(),
      speakingState: row.speaking_state_json
        ? (JSON.parse(String(row.speaking_state_json)) as SpeakingState)
        : { shadowCompleted: {}, messages: [] },
      writingState: row.writing_state_json
        ? (JSON.parse(String(row.writing_state_json)) as WritingState)
        : defaultWritingState(),
      updatedAt: String(row.updated_at),
    };
  });
}

function syncCheckinForDate(dateStr: string, prog: DailyProgress) {
  const db = getDb();
  const completedSteps =
    Number(prog.listeningDone) +
    Number(prog.readingDone) +
    Number(prog.expressionsDone) +
    Number(prog.speakingDone) +
    Number(prog.writingDone) +
    Number(prog.reviewDone);

  const reviewCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM review_logs WHERE date = ?")
    .get(dateStr) as { cnt: number };

  const listeningScore = prog.listeningState?.score ?? (prog.listeningDone ? 85 : 0);
  const readingScore = prog.readingState?.score ?? (prog.readingDone ? 85 : 0);
  const speakingScore =
    prog.speakingState?.feedback?.overallScore ??
    prog.speakingState?.monologueFeedback?.score ??
    (prog.speakingDone ? 82 : 0);
  const writingScore =
    prog.writingState?.critique?.score ?? (prog.writingDone ? 84 : 0);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO checkins (
      date, pack_id, completed_steps, minutes_spent, quiet_mode, used_freeze,
      listening_score, reading_score, speaking_score, writing_score, review_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      pack_id = excluded.pack_id,
      completed_steps = MAX(checkins.completed_steps, excluded.completed_steps),
      minutes_spent = MAX(checkins.minutes_spent, excluded.minutes_spent),
      quiet_mode = excluded.quiet_mode,
      listening_score = MAX(checkins.listening_score, excluded.listening_score),
      reading_score = MAX(checkins.reading_score, excluded.reading_score),
      speaking_score = MAX(checkins.speaking_score, excluded.speaking_score),
      writing_score = MAX(checkins.writing_score, excluded.writing_score),
      review_count = excluded.review_count,
      updated_at = excluded.updated_at
  `).run(
    dateStr,
    prog.packId,
    completedSteps,
    Math.max(prog.minutesSpent, completedSteps * 4),
    prog.quietMode ? 1 : 0,
    listeningScore,
    readingScore,
    speakingScore,
    writingScore,
    reviewCountRow.cnt,
    now,
    now
  );
}

// ── SRS Cards (FSRS) ──────────────────────────────────

function rowToCard(row: Record<string, unknown>): SrsCard {
  return {
    id: String(row.id),
    front: String(row.front),
    back: String(row.back),
    exampleEn: String(row.example_en ?? ""),
    exampleZh: String(row.example_zh ?? ""),
    note: String(row.note ?? ""),
    cardType: (row.card_type as SrsCard["cardType"]) ?? "expression",
    sourcePackId: String(row.source_pack_id ?? ""),
    sourcePackTitle: String(row.source_pack_title ?? ""),
    state: Number(row.state ?? 0) as SrsCard["state"],
    due: String(row.due),
    stability: Number(row.stability ?? 0),
    difficulty: Number(row.difficulty ?? 5.0),
    elapsedDays: Number(row.elapsed_days ?? 0),
    scheduledDays: Number(row.scheduled_days ?? 0),
    reps: Number(row.reps ?? 0),
    lapses: Number(row.lapses ?? 0),
    lastReview: row.last_review ? String(row.last_review) : null,
    createdAt: String(row.created_at),
  };
}

export function listSrsCards(filter?: "due" | "all"): SrsCard[] {
  const db = getDb();
  if (filter === "due") {
    const now = new Date().toISOString();
    const rows = db
      .prepare("SELECT * FROM srs_cards WHERE due <= ? ORDER BY due ASC")
      .all(now) as Record<string, unknown>[];
    return rows.map(rowToCard);
  }
  const rows = db
    .prepare("SELECT * FROM srs_cards ORDER BY created_at DESC")
    .all() as Record<string, unknown>[];
  return rows.map(rowToCard);
}

export function createSrsCard(input: {
  front: string;
  back: string;
  exampleEn?: string;
  exampleZh?: string;
  note?: string;
  cardType?: SrsCard["cardType"];
  sourcePackId?: string;
  sourcePackTitle?: string;
}): SrsCard {
  const db = getDb();
  const normalizedFront = input.front.trim();
  const existing = db
    .prepare("SELECT * FROM srs_cards WHERE LOWER(front) = LOWER(?) LIMIT 1")
    .get(normalizedFront) as Record<string, unknown> | undefined;
  if (existing) {
    return rowToCard(existing);
  }

  const id = `card-${crypto.randomUUID().slice(0, 10)}`;
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO srs_cards (
      id, front, back, example_en, example_zh, note, card_type,
      source_pack_id, source_pack_title, state, due, stability, difficulty,
      elapsed_days, scheduled_days, reps, lapses, last_review, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 5.0, 0, 0, 0, 0, NULL, ?)
  `).run(
    id,
    normalizedFront,
    input.back.trim(),
    input.exampleEn?.trim() ?? "",
    input.exampleZh?.trim() ?? "",
    input.note?.trim() ?? "",
    input.cardType ?? "expression",
    input.sourcePackId ?? "",
    input.sourcePackTitle ?? "",
    now,
    now
  );

  const row = db.prepare("SELECT * FROM srs_cards WHERE id = ?").get(id) as Record<string, unknown>;
  return rowToCard(row);
}

export function reviewSrsCard(cardId: string, rating: FsrsRating): { card: SrsCard; label: string } {
  const db = getDb();
  const row = db.prepare("SELECT * FROM srs_cards WHERE id = ?").get(cardId) as
    | Record<string, unknown>
    | undefined;
  if (!row) {
    throw new Error("Card not found");
  }
  const card = rowToCard(row);
  const now = new Date();
  const res = scheduleFsrs(card, rating, now);

  db.prepare(`
    UPDATE srs_cards SET
      state = ?,
      due = ?,
      stability = ?,
      difficulty = ?,
      elapsed_days = ?,
      scheduled_days = ?,
      reps = ?,
      lapses = ?,
      last_review = ?
    WHERE id = ?
  `).run(
    res.state,
    res.due,
    res.stability,
    res.difficulty,
    res.elapsedDays,
    res.scheduledDays,
    res.reps,
    res.lapses,
    res.lastReview,
    cardId
  );

  const dateStr = getLocalDateStr(now);
  db.prepare(
    "INSERT INTO review_logs (card_id, rating, reviewed_at, date) VALUES (?, ?, ?, ?)"
  ).run(cardId, rating, res.lastReview, dateStr);

  const reviewCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM review_logs WHERE date = ?")
    .get(dateStr) as { cnt: number };

  const existingCheckin = db
    .prepare("SELECT * FROM checkins WHERE date = ?")
    .get(dateStr);
  if (existingCheckin) {
    db.prepare("UPDATE checkins SET review_count = ?, updated_at = ? WHERE date = ?").run(
      reviewCountRow.cnt,
      res.lastReview,
      dateStr
    );
  } else {
    db.prepare(`
      INSERT INTO checkins (date, completed_steps, minutes_spent, review_count, created_at, updated_at)
      VALUES (?, 1, 5, ?, ?, ?)
    `).run(dateStr, reviewCountRow.cnt, res.lastReview, res.lastReview);
  }

  const updated = db.prepare("SELECT * FROM srs_cards WHERE id = ?").get(cardId) as Record<
    string,
    unknown
  >;
  return { card: rowToCard(updated), label: res.label };
}

export function deleteSrsCard(cardId: string) {
  const db = getDb();
  db.prepare("DELETE FROM srs_cards WHERE id = ?").run(cardId);
}

// ── Dashboard, Heatmap, Streak & Freezes ──────────────

export function getDashboardData() {
  const db = getDb();
  const today = getLocalDateStr();
  const checkinRows = db
    .prepare("SELECT * FROM checkins ORDER BY date ASC")
    .all() as Record<string, unknown>[];

  const checkins: CheckinDay[] = checkinRows.map((r) => ({
    date: String(r.date),
    packId: r.pack_id ? String(r.pack_id) : null,
    completedSteps: Number(r.completed_steps ?? 0),
    minutesSpent: Number(r.minutes_spent ?? 0),
    quietMode: Boolean(r.quiet_mode),
    usedFreeze: Boolean(r.used_freeze),
    listeningScore: Number(r.listening_score ?? 0),
    readingScore: Number(r.reading_score ?? 0),
    speakingScore: Number(r.speaking_score ?? 0),
    writingScore: Number(r.writing_score ?? 0),
    reviewCount: Number(r.review_count ?? 0),
  }));

  const checkinMap = new Map(checkins.map((c) => [c.date, c]));

  let currentStreak = 0;
  const cursor = new Date();
  const todayRec = checkinMap.get(today);
  const todayActive =
    todayRec && (todayRec.completedSteps >= 2 || todayRec.usedFreeze || todayRec.reviewCount >= 3);
  if (!todayActive) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (true) {
    const key = getLocalDateStr(cursor);
    const rec = checkinMap.get(key);
    if (rec && (rec.completedSteps >= 2 || rec.usedFreeze || rec.reviewCount >= 3)) {
      currentStreak += 1;
      cursor.setDate(cursor.getDate() - 1);
    } else {
      break;
    }
  }

  let longestStreak = 0;
  let running = 0;
  let prevDate: Date | null = null;
  for (const c of checkins) {
    const active = c.completedSteps >= 2 || c.usedFreeze || c.reviewCount >= 3;
    if (!active) continue;
    const d = new Date(`${c.date}T00:00:00`);
    if (prevDate && Math.round((d.getTime() - prevDate.getTime()) / 86400000) === 1) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevDate = d;
  }

  const monthPrefix = today.slice(0, 7);
  const freezesUsedThisMonth = checkins.filter(
    (c) => c.date.startsWith(monthPrefix) && c.usedFreeze
  ).length;
  const streakFreezesLeft = Math.max(0, 2 - freezesUsedThisMonth);

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
  const weekStart = getLocalDateStr(sevenDaysAgo);
  const weekCheckins = checkins.filter((c) => c.date >= weekStart && c.date <= today);

  const avg = (nums: number[]) =>
    nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : 0;

  const listeningAvg = avg(weekCheckins.map((c) => c.listeningScore).filter((n) => n > 0));
  const readingAvg = avg(weekCheckins.map((c) => c.readingScore).filter((n) => n > 0));
  const speakingAvg = avg(weekCheckins.map((c) => c.speakingScore).filter((n) => n > 0));
  const writingAvg = avg(weekCheckins.map((c) => c.writingScore).filter((n) => n > 0));
  const weekReviews = weekCheckins.reduce((sum, c) => sum + c.reviewCount, 0);
  const weekMinutes = weekCheckins.reduce((sum, c) => sum + c.minutesSpent, 0);
  const weekActiveDays = weekCheckins.filter(
    (c) => c.completedSteps >= 2 || c.usedFreeze || c.reviewCount >= 3
  ).length;

  const totalCardsRow = db.prepare("SELECT COUNT(*) as cnt FROM srs_cards").get() as {
    cnt: number;
  };
  const masteredCardsRow = db
    .prepare("SELECT COUNT(*) as cnt FROM srs_cards WHERE state = 2 AND scheduled_days >= 5")
    .get() as { cnt: number };
  const dueCardsRow = db
    .prepare("SELECT COUNT(*) as cnt FROM srs_cards WHERE due <= ?")
    .get(new Date().toISOString()) as { cnt: number };

  const completedPacksRow = db
    .prepare("SELECT COUNT(DISTINCT pack_id) as cnt FROM daily_progress WHERE checked_in = 1")
    .get() as { cnt: number };

  const totalMinutes = checkins.reduce((sum, c) => sum + c.minutesSpent, 0);
  const totalCheckinDays = checkins.filter(
    (c) => c.completedSteps >= 2 || c.usedFreeze || c.reviewCount >= 3
  ).length;

  const heatmap: Array<{
    date: string;
    level: 0 | 1 | 2 | 3 | 4;
    minutes: number;
    steps: number;
    usedFreeze: boolean;
  }> = [];
  for (let i = 167; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = getLocalDateStr(d);
    const rec = checkinMap.get(key);
    let level: 0 | 1 | 2 | 3 | 4 = 0;
    if (rec) {
      if (rec.usedFreeze) level = 1;
      else if (rec.completedSteps >= 5) level = 4;
      else if (rec.completedSteps >= 3) level = 3;
      else if (rec.completedSteps >= 2 || rec.reviewCount >= 3) level = 2;
      else if (rec.completedSteps >= 1 || rec.reviewCount >= 1) level = 1;
    }
    heatmap.push({
      date: key,
      level,
      minutes: rec?.minutesSpent ?? 0,
      steps: rec?.completedSteps ?? 0,
      usedFreeze: Boolean(rec?.usedFreeze),
    });
  }

  return {
    today,
    todayCheckedIn: Boolean(todayActive),
    currentStreak,
    longestStreak,
    streakFreezesLeft,
    totalCheckinDays,
    totalMinutes,
    completedPacksCount: completedPacksRow.cnt,
    totalCards: totalCardsRow.cnt,
    masteredCards: masteredCardsRow.cnt,
    dueCards: dueCardsRow.cnt,
    weekly: {
      activeDays: weekActiveDays,
      minutes: weekMinutes,
      reviews: weekReviews,
      dimensions: {
        listening: listeningAvg,
        reading: readingAvg,
        speaking: speakingAvg,
        writing: writingAvg,
        review: Math.min(100, Math.round((weekReviews / 25) * 100)),
      },
    },
    heatmap,
    recentCheckins: checkins.slice(-14).reverse(),
  };
}

export function applyStreakFreeze(
  targetDate?: string
): { applied: boolean; date: string; message: string } {
  const db = getDb();
  const dash = getDashboardData();
  if (dash.streakFreezesLeft <= 0) {
    return {
      applied: false,
      date: targetDate ?? dash.today,
      message: "本月保卡券已用完（每月 2 张）。",
    };
  }
  const d = new Date();
  d.setDate(d.getDate() - 1);
  const dateStr = targetDate || getLocalDateStr(d);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO checkins (date, completed_steps, minutes_spent, used_freeze, created_at, updated_at)
    VALUES (?, 0, 0, 1, ?, ?)
    ON CONFLICT(date) DO UPDATE SET used_freeze = 1, updated_at = excluded.updated_at
  `).run(dateStr, now, now);

  return {
    applied: true,
    date: dateStr,
    message: `已为 ${dateStr} 使用 1 张保卡券，连续打卡记录已保护。`,
  };
}

// ── Settings ──────────────────────────────────────────

export function getSettingRaw(key: string): string | null {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setSettingRaw(key: string, value: string) {
  const db = getDb();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `).run(key, value, now);
}

export function getAppSettings(maskSecrets = true): AppSettings {
  const db = getDb();
  const rows = db.prepare("SELECT key, value FROM settings").all() as Array<{
    key: string;
    value: string;
  }>;
  const map = new Map(rows.map((r) => [r.key, r.value]));

  const envApiUrl = process.env.BRAIN_API_URL || "https://ark.cn-beijing.volces.com/api/v3";
  const envApiKey = process.env.BRAIN_API_KEY || "";
  const envModel = process.env.BRAIN_MODEL_NAME || "";
  const envGeminiKey = process.env.GEMINI_API_KEY || "";
  const envGeminiModel = process.env.GEMINI_MODEL_NAME || "gemini-2.5-flash";
  const hasBrainEnv = Boolean(envApiKey && envApiUrl && envModel);
  const hasLiteEnv = Boolean(
    process.env.LITE_API_URL && process.env.LITE_API_KEY && process.env.LITE_MODEL_NAME
  );
  const hasEnvTts = Boolean(
    process.env.TTS_APPID && process.env.TTS_ACCESS_TOKEN && process.env.TTS_HOST
  );

  const rawApiKey = map.get("apiKey") || envApiKey;
  const rawGeminiKey = map.get("geminiApiKey") || envGeminiKey;
  const passcode = map.get("passcode") || process.env.APP_PASSCODE || "";

  const mask = (v: string) => {
    if (!v) return "";
    if (!maskSecrets) return v;
    if (v.length <= 8) return "••••••••";
    return `${v.slice(0, 4)}••••${v.slice(-4)}`;
  };

  const dash = getDashboardData();
  const rawVocabCount = Number(map.get("dailyVocabCount") || "12");
  const dailyVocabCount: 10 | 12 | 15 =
    rawVocabCount === 10 || rawVocabCount === 15 ? rawVocabCount : 12;

  const rawLevel = map.get("preferredLevel") as CefrLevel | undefined;
  const preferredLevel: CefrLevel =
    rawLevel && ["B1", "B1+", "B2", "B2+"].includes(rawLevel) ? rawLevel : "B2";

  const rawCat = map.get("preferredCategory") as AppSettings["preferredCategory"] | undefined;
  const preferredCategory: AppSettings["preferredCategory"] =
    rawCat && ["mixed", "workplace", "tech", "daily"].includes(rawCat) ? rawCat : "mixed";

  const defaultAiProvider: AppSettings["aiProvider"] =
    !hasBrainEnv && !hasLiteEnv && envGeminiKey ? "gemini" : "openai_compatible";
  const aiProvider =
    (map.get("aiProvider") as AppSettings["aiProvider"]) || defaultAiProvider;
  const hasEnvAiKey =
    aiProvider === "gemini" ? Boolean(envGeminiKey) : Boolean(hasBrainEnv || hasLiteEnv);

  return {
    aiProvider,
    apiUrl: map.get("apiUrl") || envApiUrl,
    apiKey: mask(rawApiKey),
    modelName: map.get("modelName") || envModel,
    geminiApiKey: mask(rawGeminiKey),
    geminiModelName: map.get("geminiModelName") || envGeminiModel,
    ttsProvider:
      (map.get("ttsProvider") as AppSettings["ttsProvider"]) ||
      (hasEnvTts ? "volcano" : "browser"),
    ttsVoicePrimary: map.get("ttsVoicePrimary") || "en_female_anna_mars_bigtts",
    ttsVoiceSecondary: map.get("ttsVoiceSecondary") || "en_male_adam_mars_bigtts",
    defaultPlaybackRate: Number(map.get("defaultPlaybackRate") || "1.0"),
    dailyGoalMinutes: Number(map.get("dailyGoalMinutes") || "25"),
    quietModeDefault: map.get("quietModeDefault") === "true",
    autoGenerateDaily: map.get("autoGenerateDaily") === "true",
    preferredLevel,
    preferredCategory,
    customInterests: map.get("customInterests") || "",
    dailyVocabCount,
    lastAutoGeneratedDate: map.get("lastAutoGeneratedDate") || "",
    passcodeEnabled: Boolean(passcode),
    hasEnvAiKey,
    hasEnvTts,
    streakFreezesLeft: dash.streakFreezesLeft,
  };
}

// ── Daily High-Frequency Words ────────────────────────

export interface RichVocabInput extends VocabWord {
  synonyms?: string[];
  usageTip?: string;
  wordFamily?: string;
}

function vocabToState(v: RichVocabInput): DailyVocabWordState {
  return {
    wordId: v.id,
    word: v.word,
    phonetic: v.phonetic,
    pos: v.pos,
    meaningZh: v.meaningZh,
    collocation: v.collocation,
    exampleEn: v.exampleEn,
    exampleZh: v.exampleZh,
    synonyms: v.synonyms,
    usageTip: v.usageTip,
    wordFamily: v.wordFamily,
    readDone: false,
    spellDone: false,
    spellAttempts: 0,
    missed: false,
  };
}

export function getAllSeenVocabWords(): Set<string> {
  const db = getDb();
  const rows = db.prepare("SELECT words_json FROM daily_vocab").all() as Array<{
    words_json: string;
  }>;
  const seen = new Set<string>();
  for (const r of rows) {
    try {
      const arr = JSON.parse(r.words_json) as DailyVocabWordState[];
      for (const item of arr) {
        if (item.word) seen.add(item.word.toLowerCase());
      }
    } catch {
      // ignore malformed
    }
  }
  return seen;
}

function shuffleCopy<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function pickNextVocabFromBank(
  exclude = new Set<string>(),
  count = 12,
  currentBatchWords = new Set<string>()
): VocabWord[] {
  const target = Math.max(5, Math.min(20, count));
  const fresh = HIGH_FREQ_VOCAB_BANK.filter((v) => !exclude.has(v.word.toLowerCase()));
  if (fresh.length >= target) return fresh.slice(0, target);

  // When all bank words have been seen before, rotate through words NOT in today's current batch first
  const seenNotCurrent = shuffleCopy(
    HIGH_FREQ_VOCAB_BANK.filter(
      (v) =>
        exclude.has(v.word.toLowerCase()) &&
        !currentBatchWords.has(v.word.toLowerCase())
    )
  );
  const seenCurrent = shuffleCopy(
    HIGH_FREQ_VOCAB_BANK.filter((v) => currentBatchWords.has(v.word.toLowerCase()))
  );
  return [...fresh, ...seenNotCurrent, ...seenCurrent].slice(0, target);
}

export function pickNextTenFromBank(exclude = new Set<string>()): VocabWord[] {
  return pickNextVocabFromBank(exclude, 10);
}

export function getOrCreateDailyVocab(dateStr = getLocalDateStr()): DailyVocabSession {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM daily_vocab WHERE date = ?")
    .get(dateStr) as Record<string, unknown> | undefined;

  if (row) {
    return {
      date: String(row.date),
      words: JSON.parse(String(row.words_json)) as DailyVocabWordState[],
      completedCount: Number(row.completed_count ?? 0),
      done: Boolean(row.done),
      updatedAt: String(row.updated_at),
    };
  }

  const settings = getAppSettings(true);
  const seen = getAllSeenVocabWords();
  const picked = pickNextVocabFromBank(seen, settings.dailyVocabCount).map(vocabToState);
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO daily_vocab (date, words_json, completed_count, done, updated_at)
    VALUES (?, ?, 0, 0, ?)
  `).run(dateStr, JSON.stringify(picked), now);

  return {
    date: dateStr,
    words: picked,
    completedCount: 0,
    done: false,
    updatedAt: now,
  };
}

export function updateDailyVocab(
  words: DailyVocabWordState[],
  dateStr = getLocalDateStr()
): DailyVocabSession {
  const db = getDb();
  const completedCount = words.filter((w) => w.spellDone).length;
  const done = completedCount >= words.length && words.length > 0;
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO daily_vocab (date, words_json, completed_count, done, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      words_json = excluded.words_json,
      completed_count = excluded.completed_count,
      done = excluded.done,
      updated_at = excluded.updated_at
  `).run(dateStr, JSON.stringify(words), completedCount, done ? 1 : 0, now);

  for (const w of words) {
    if (w.missed) {
      createSrsCard({
        front: w.word,
        back: `${w.pos} ${w.meaningZh}`,
        exampleEn: w.exampleEn,
        exampleZh: w.exampleZh,
        note: `常见搭配：${w.collocation}（每日词汇拼写错词自动收录）`,
        cardType: "vocab",
        sourcePackId: `vocab-${dateStr}`,
        sourcePackTitle: `每日核心词 (${dateStr})`,
      });
    }
  }

  return {
    date: dateStr,
    words,
    completedCount,
    done,
    updatedAt: now,
  };
}

export function replaceDailyVocabWords(
  newWords: RichVocabInput[],
  dateStr = getLocalDateStr()
): DailyVocabSession {
  const states = newWords.slice(0, 15).map(vocabToState);
  return updateDailyVocab(states, dateStr);
}
