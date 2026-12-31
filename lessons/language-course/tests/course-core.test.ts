import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import {
  getAppSettings,
  getDashboardData,
  getDb,
  getOrCreateDailyProgress,
  getOrCreateDailyVocab,
  getPackById,
  hasUserActivityToday,
  listPacks,
  listStudyHistory,
  pickNextVocabFromBank,
  resetDbConnection,
  setSettingRaw,
  updateDailyProgress,
  updatePackSection,
} from "../src/lib/db";
import {
  buildBaselineFallbackContent,
  normalizeExpressionsSection,
  normalizeListeningSection,
  normalizeReadingSection,
  normalizeSpeakingSection,
  normalizeWritingSection,
} from "../src/lib/pack-enrichment";
import { callLlm, isAiConfigured, parseJsonSafe } from "../src/lib/ai";
import { isTargetPhraseUsed, playAudioUrl, stopAllAudio } from "../src/lib/audio-client";
import { previewIntervals, scheduleFsrs } from "../src/lib/fsrs";
import { HIGH_FREQ_VOCAB_BANK } from "../src/lib/vocab-bank";
import type { KeyExpression, ListeningLine, ReadingContent, SrsCard } from "../src/lib/types";

function withTempDb(fn: (dbPath: string) => void | Promise<void>) {
  return async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lang-course-test-"));
    const dbPath = path.join(tmpDir, "test.db");
    const prev = process.env.LANGUAGE_COURSE_DB_PATH;
    process.env.LANGUAGE_COURSE_DB_PATH = dbPath;
    resetDbConnection();
    try {
      await fn(dbPath);
    } finally {
      resetDbConnection();
      if (prev === undefined) delete process.env.LANGUAGE_COURSE_DB_PATH;
      else process.env.LANGUAGE_COURSE_DB_PATH = prev;
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

test(
  "migrates legacy SQLite schema without losing existing progress rows",
  withTempDb((dbPath) => {
    // Seed a legacy DB missing is_customized, reading_done, reading_state_json, reading_score
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE packs (
        id TEXT PRIMARY KEY,
        slug TEXT UNIQUE NOT NULL,
        title TEXT NOT NULL,
        title_zh TEXT NOT NULL,
        category TEXT NOT NULL,
        level TEXT NOT NULL,
        duration_min INTEGER DEFAULT 18,
        summary TEXT NOT NULL,
        context_note TEXT NOT NULL,
        is_seed INTEGER DEFAULT 0,
        sort_order INTEGER DEFAULT 100,
        content_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE daily_progress (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        date TEXT NOT NULL,
        pack_id TEXT NOT NULL,
        listening_done INTEGER DEFAULT 0,
        expressions_done INTEGER DEFAULT 0,
        speaking_done INTEGER DEFAULT 0,
        writing_done INTEGER DEFAULT 0,
        review_done INTEGER DEFAULT 0,
        quiet_mode INTEGER DEFAULT 0,
        checked_in INTEGER DEFAULT 0,
        minutes_spent INTEGER DEFAULT 0,
        listening_state_json TEXT,
        speaking_state_json TEXT,
        writing_state_json TEXT,
        updated_at TEXT NOT NULL,
        UNIQUE(date, pack_id)
      );
      CREATE TABLE checkins (
        date TEXT PRIMARY KEY,
        pack_id TEXT,
        completed_steps INTEGER DEFAULT 0,
        minutes_spent INTEGER DEFAULT 0,
        quiet_mode INTEGER DEFAULT 0,
        used_freeze INTEGER DEFAULT 0,
        listening_score INTEGER DEFAULT 0,
        speaking_score INTEGER DEFAULT 0,
        writing_score INTEGER DEFAULT 0,
        review_count INTEGER DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    legacy
      .prepare(
        `INSERT INTO daily_progress (date, pack_id, listening_done, minutes_spent, updated_at)
         VALUES ('2026-01-15', 'seed-01-standup-blocker', 1, 12, '2026-01-15T10:00:00.000Z')`
      )
      .run();
    legacy.close();

    // Now open via app's getDb() which should migrate safely
    const db = getDb();
    const packCols = (
      db.prepare("PRAGMA table_info(packs)").all() as Array<{ name: string }>
    ).map((c) => c.name);
    assert.ok(packCols.includes("is_customized"));

    const prog = getOrCreateDailyProgress("seed-01-standup-blocker", "2026-01-15");
    assert.equal(prog.listeningDone, true);
    assert.equal(prog.readingDone, false);
    assert.equal(prog.minutesSpent, 12);
    assert.deepEqual(prog.readingState.answers, {});
  })
);

test(
  "enriches all 16 seed packs with coherent Reading, Monologue, Warmups, and Connected Speech",
  withTempDb(() => {
    const packs = listPacks();
    assert.ok(packs.length >= 16, `Expected >=16 seed packs, got ${packs.length}`);
    for (const pack of packs) {
      assert.ok(pack.content.reading, `Missing reading on ${pack.id}`);
      assert.ok(pack.content.reading.paragraphs.length >= 3);
      assert.ok(pack.content.reading.keyVocabulary.length >= 3);
      assert.ok(pack.content.reading.grammarBreakdowns.length >= 1);
      assert.ok(pack.content.reading.questions.length >= 3);
      for (const q of pack.content.reading.questions) {
        assert.ok(q.answerIndex >= 0 && q.answerIndex < q.options.length);
      }

      assert.ok(pack.content.speaking.monologue, `Missing monologue on ${pack.id}`);
      assert.equal(pack.content.speaking.monologue.prepPoints.length, 4);

      assert.ok(pack.content.writing.warmupSentences && pack.content.writing.warmupSentences.length >= 3);
      assert.ok(pack.content.writing.checklist && pack.content.writing.checklist.length >= 3);
    }
  })
);

test(
  "updatePackSection persists custom section, survives seed re-sync, and resets only that section's progress",
  withTempDb(() => {
    const dateStr = "2026-05-01";
    const packId = "seed-01-standup-blocker";

    // Mark multiple steps done including reading
    updateDailyProgress(
      packId,
      {
        listeningDone: true,
        readingDone: true,
        readingState: {
          answers: { rq1: 1 },
          paragraphsRead: ["p1"],
          showTranslation: true,
          score: 94,
        },
        writingDone: true,
        checkedIn: true,
        minutesSpent: 20,
      },
      dateStr
    );

    const freshReading: ReadingContent = {
      title: "Fresh AI-Refreshed Deep Dive",
      genre: "工程复盘",
      estimatedMin: 6,
      paragraphs: [
        { id: "p1", en: "Paragraph one with fresh vocabulary and structure.", zh: "第一段中文。" },
        { id: "p2", en: "Paragraph two explaining trade-offs clearly.", zh: "第二段中文。" },
      ],
      keyVocabulary: [
        { term: "trade-off", phonetic: "/ˈtreɪd.ɒf/", meaningZh: "权衡取舍", contextNote: "高频工程词" },
      ],
      grammarBreakdowns: [
        {
          id: "g1",
          sentence: "Paragraph two explaining trade-offs clearly.",
          structureZh: "结构分析",
          takeawayFormula: "X involves a trade-off between A and B.",
        },
      ],
      questions: [
        {
          id: "rq1",
          type: "main_idea",
          question: "What is the focus?",
          options: ["Trade-offs", "Nothing"],
          answerIndex: 0,
          explanation: "第一段和第二段聚焦权衡取舍。",
        },
      ],
    };

    const { pack, progress } = updatePackSection(packId, "reading", freshReading, dateStr);
    assert.equal(pack.isCustomized, true);
    assert.equal(pack.content.reading?.title, "Fresh AI-Refreshed Deep Dive");

    // Only reading progress should be reset; listening, writing, and checkedIn must remain true
    assert.equal(progress.readingDone, false);
    assert.deepEqual(progress.readingState.answers, {});
    assert.equal(progress.listeningDone, true);
    assert.equal(progress.writingDone, true);
    assert.equal(progress.checkedIn, true);

    // Simulate server restart -> seedPacksIfNeeded runs again
    resetDbConnection();
    const reloaded = getPackById(packId);
    assert.ok(reloaded);
    assert.equal(reloaded.isCustomized, true);
    assert.equal(
      reloaded.content.reading?.title,
      "Fresh AI-Refreshed Deep Dive",
      "Seed re-upsert must not overwrite customized pack"
    );
  })
);

test(
  "dashboard tracks reading score across 5 dimensions and study history includes reading",
  withTempDb(() => {
    const today = getDashboardData().today;
    const packId = "seed-01-standup-blocker";
    assert.equal(hasUserActivityToday(today), false);

    updateDailyProgress(
      packId,
      {
        listeningDone: true,
        listeningState: { step: 3, answers: {}, dictationInputs: {}, dictationChecked: true, score: 88 },
        readingDone: true,
        readingState: { answers: { rq1: 1 }, paragraphsRead: ["p1"], showTranslation: false, score: 92 },
        minutesSpent: 15,
      },
      today
    );

    assert.equal(hasUserActivityToday(today), true);
    const dash = getDashboardData();
    assert.equal(dash.weekly.dimensions.listening, 88);
    assert.equal(dash.weekly.dimensions.reading, 92);

    const history = listStudyHistory(10);
    assert.equal(history.length, 1);
    assert.equal(history[0].readingDone, true);
    assert.equal(history[0].readingState.score, 92);
    assert.equal(history[0].completedSteps, 2);
  })
);

test(
  "settings preferences & vocab batch sizing work cleanly",
  withTempDb(() => {
    setSettingRaw("dailyVocabCount", "15");
    setSettingRaw("preferredLevel", "B2+");
    setSettingRaw("preferredCategory", "tech");
    setSettingRaw("customInterests", "AI agents, system design");
    setSettingRaw("autoGenerateDaily", "true");

    const settings = getAppSettings(true);
    assert.equal(settings.dailyVocabCount, 15);
    assert.equal(settings.preferredLevel, "B2+");
    assert.equal(settings.preferredCategory, "tech");
    assert.equal(settings.customInterests, "AI agents, system design");
    assert.equal(settings.autoGenerateDaily, true);

    const session = getOrCreateDailyVocab("2026-06-01");
    assert.equal(session.words.length, 15);

    // Exhausting seen words wraps gracefully without crashing
    const almostAll = new Set(pickNextVocabFromBank(new Set(), 20).map((w) => w.word.toLowerCase()));
    const nextBatch = pickNextVocabFromBank(almostAll, 12);
    assert.equal(nextBatch.length, 12);
  })
);

test(
  "defensive section normalizers sanitize malformed AI output safely",
  withTempDb(() => {
    const basePack = getPackById("seed-01-standup-blocker")!;

    // Malformed / too-short payloads fall back cleanly
    assert.deepEqual(normalizeListeningSection(null, basePack.content.listening), basePack.content.listening);
    assert.deepEqual(normalizeReadingSection({ paragraphs: [] }, basePack.content.reading!), basePack.content.reading);
    assert.deepEqual(normalizeExpressionsSection([], basePack.content.expressions), basePack.content.expressions);
    assert.deepEqual(normalizeSpeakingSection({}, basePack.content.speaking), basePack.content.speaking);
    assert.deepEqual(normalizeWritingSection({}, basePack.content.writing), basePack.content.writing);

    // Out-of-bounds answerIndex & unknown lineId get clamped/remapped safely
    const sanitizedListening = normalizeListeningSection(
      {
        setting: "Fresh scene",
        lines: [
          { id: "x1", speaker: "A", en: "Line 1", zh: "一" },
          { id: "x2", speaker: "B", en: "Line 2", zh: "二" },
          { id: "x3", speaker: "A", en: "Line 3", zh: "三" },
          { id: "x4", speaker: "B", en: "Line 4", zh: "四" },
        ],
        comprehensionQuestions: [
          { id: "q1", question: "Q?", options: ["Opt0", "Opt1"], answerIndex: 99, explanation: "exp" },
        ],
        dictationBlanks: [
          { id: "d1", lineId: "nonexistent", before: "", targetChunk: "Line", after: " 1", hintZh: "hint" },
        ],
      },
      basePack.content.listening
    );
    assert.equal(sanitizedListening.comprehensionQuestions[0].answerIndex, 1);
    assert.equal(sanitizedListening.dictationBlanks[0].lineId, "x1");

    // parseJsonSafe handles fenced and prose-wrapped JSON
    assert.deepEqual(parseJsonSafe<{ a: number }>("```json\n{\"a\": 42}\n```"), { a: 42 });
    assert.deepEqual(parseJsonSafe<{ ok: boolean }>("Here you go: {\"ok\": true} thanks!"), { ok: true });
    assert.throws(() => parseJsonSafe("not json at all"));
  })
);

test("FSRS scheduling produces monotonic intervals across ratings 1..4", () => {
  const card: SrsCard = {
    id: "c1",
    front: "hit a snag",
    back: "遇到小卡点",
    exampleEn: "We hit a snag.",
    exampleZh: "我们遇到了小卡点。",
    note: "",
    cardType: "expression",
    sourcePackId: "p1",
    sourcePackTitle: "P1",
    state: 0,
    due: new Date().toISOString(),
    stability: 0,
    difficulty: 5,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    lastReview: null,
    createdAt: new Date().toISOString(),
  };
  const now = new Date("2026-05-01T12:00:00.000Z");
  const r1 = scheduleFsrs(card, 1, now);
  const r2 = scheduleFsrs(card, 2, now);
  const r3 = scheduleFsrs(card, 3, now);
  const r4 = scheduleFsrs(card, 4, now);
  assert.ok(r1.scheduledDays <= r2.scheduledDays);
  assert.ok(r2.scheduledDays <= r3.scheduledDays);
  assert.ok(r3.scheduledDays <= r4.scheduledDays);

  const previews = previewIntervals(card);
  assert.ok(previews[1] && previews[2] && previews[3] && previews[4]);
});

test(
  "normalizers do not crash or emit empty arrays when AI arrays contain invalid objects",
  withTempDb(() => {
    const basePack = getPackById("seed-01-standup-blocker")!;

    // 5 invalid line objects (missing .en) previously passed length >= 4 then crashed on lines[0].id
    const badLines = Array.from({ length: 5 }, () => ({} as ListeningLine));
    const safeListening = normalizeListeningSection(
      {
        lines: badLines,
        comprehensionQuestions: [{ id: "q1", question: "Q?", options: ["", ""], answerIndex: 0, explanation: "" }],
        dictationBlanks: [{ id: "d1", lineId: "x", before: "", targetChunk: "", after: "", hintZh: "" }],
      },
      basePack.content.listening
    );
    assert.deepEqual(safeListening, basePack.content.listening);

    // Valid lines but empty/invalid sub-arrays must fall back to non-empty fallback arrays
    const partialListening = normalizeListeningSection(
      {
        lines: [
          { id: "l1", speaker: "A", en: "First line here.", zh: "一" },
          { id: "l2", speaker: "B", en: "Second line here.", zh: "二" },
          { id: "l3", speaker: "A", en: "Third line here.", zh: "三" },
          { id: "l4", speaker: "B", en: "Fourth line here.", zh: "四" },
        ],
        comprehensionQuestions: [{ id: "q1", question: "Q?", options: ["   ", ""], answerIndex: 0, explanation: "" }],
        dictationBlanks: [{ id: "d1", lineId: "l1", before: "", targetChunk: "   ", after: "", hintZh: "" }],
      },
      basePack.content.listening
    );
    assert.ok(partialListening.comprehensionQuestions.length > 0);
    assert.ok(partialListening.dictationBlanks.length > 0);

    // Reading with 3 empty paragraph objects must fall back
    const safeReading = normalizeReadingSection(
      {
        paragraphs: [
          { id: "p1", en: "", zh: "" },
          { id: "p2", en: "   ", zh: "" },
          { id: "p3", en: "", zh: "" },
        ],
      },
      basePack.content.reading!
    );
    assert.deepEqual(safeReading, basePack.content.reading);

    // Expressions with 4 invalid objects must fall back (never return [])
    const badExprs = Array.from({ length: 4 }, () => ({ phrase: "", meaningZh: "" } as KeyExpression));
    const safeExprs = normalizeExpressionsSection(badExprs, basePack.content.expressions);
    assert.deepEqual(safeExprs, basePack.content.expressions);

    // Baseline fallback pack content is complete for generateCustomPack safety
    const baseline = buildBaselineFallbackContent("Negotiating deadlines", "协商截止时间");
    assert.ok(baseline.listening.lines.length >= 4);
    assert.ok(baseline.reading && baseline.reading.paragraphs.length >= 3);
    assert.ok(baseline.expressions.length >= 3);
    assert.ok(baseline.speaking.monologue && baseline.speaking.monologue.prepPoints.length === 4);
    assert.ok(baseline.writing.warmupSentences && baseline.writing.warmupSentences.length >= 3);
  })
);

test(
  "vocab bank refresh rotates away from current batch when all bank words are seen",
  withTempDb(() => {
    const allSeen = new Set(HIGH_FREQ_VOCAB_BANK.map((w) => w.word.toLowerCase()));
    const currentBatch = new Set(HIGH_FREQ_VOCAB_BANK.slice(0, 12).map((w) => w.word.toLowerCase()));
    const nextBatch = pickNextVocabFromBank(allSeen, 12, currentBatch);
    assert.equal(nextBatch.length, 12);
    const overlap = nextBatch.filter((w) => currentBatch.has(w.word.toLowerCase())).length;
    assert.equal(overlap, 0, "Refreshed bank batch should rotate away from current batch when bank has enough words");
  })
);

test(
  "updateDailyProgress resolves pack slug as cleanly as pack id",
  withTempDb(() => {
    const pack = getPackById("seed-01-standup-blocker")!;
    const dateStr = "2026-07-01";
    const updated = updateDailyProgress(pack.slug, { readingDone: true }, dateStr);
    assert.equal(updated.packId, pack.id);
    assert.equal(updated.readingDone, true);

    const reloaded = getOrCreateDailyProgress(pack.id, dateStr);
    assert.equal(reloaded.readingDone, true);
  })
);

test("isTargetPhraseUsed avoids stopword false positives and matches inflections", () => {
  assert.equal(isTargetPhraseUsed("See you on Monday morning.", "on the same page"), false);
  assert.equal(isTargetPhraseUsed("Let's align so we are on the same page.", "on the same page"), true);
  assert.equal(isTargetPhraseUsed("We locked in the rollout scope yesterday.", "lock in [a plan / scope]"), true);
  assert.equal(isTargetPhraseUsed("I walked him through the architecture.", "walk through [details]"), true);
  assert.equal(isTargetPhraseUsed("Please take a seat.", "take a look at"), false);
});

test(
  "getAppSettings().hasEnvAiKey stays aligned with isAiConfigured() across BRAIN, LITE, and Gemini envs",
  withTempDb(() => {
    const envKeys = [
      "BRAIN_API_URL",
      "BRAIN_API_KEY",
      "BRAIN_MODEL_NAME",
      "LITE_API_URL",
      "LITE_API_KEY",
      "LITE_MODEL_NAME",
      "GEMINI_API_KEY",
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }

    try {
      // 1. Nothing configured
      assert.equal(getAppSettings(true).hasEnvAiKey, false);
      assert.equal(isAiConfigured(), false);

      // 2. Only LITE_* fully configured
      process.env.LITE_API_URL = "https://lite.example.com/v1";
      process.env.LITE_API_KEY = "lite-secret";
      process.env.LITE_MODEL_NAME = "lite-model";
      assert.equal(getAppSettings(true).hasEnvAiKey, true);
      assert.equal(isAiConfigured(), true);

      // 3. Partial LITE_* (missing model name) -> false
      delete process.env.LITE_MODEL_NAME;
      assert.equal(getAppSettings(true).hasEnvAiKey, false);
      assert.equal(isAiConfigured(), false);

      // 4. BRAIN_API_KEY without BRAIN_MODEL_NAME -> false
      process.env.BRAIN_API_KEY = "brain-secret";
      assert.equal(getAppSettings(true).hasEnvAiKey, false);
      assert.equal(isAiConfigured(), false);

      // 5. BRAIN_API_KEY + BRAIN_MODEL_NAME -> true
      process.env.BRAIN_MODEL_NAME = "brain-model";
      assert.equal(getAppSettings(true).hasEnvAiKey, true);
      assert.equal(isAiConfigured(), true);

      // 6. Only GEMINI_API_KEY -> auto-selects gemini, both true
      delete process.env.BRAIN_API_KEY;
      delete process.env.BRAIN_MODEL_NAME;
      process.env.GEMINI_API_KEY = "AIza-test";
      assert.equal(getAppSettings(true).aiProvider, "gemini");
      assert.equal(getAppSettings(true).hasEnvAiKey, true);
      assert.equal(isAiConfigured(), true);

      // 7. Explicit provider mismatch: openai_compatible with only GEMINI_API_KEY -> both false
      setSettingRaw("aiProvider", "openai_compatible");
      assert.equal(getAppSettings(true).hasEnvAiKey, false);
      assert.equal(isAiConfigured(), false);

      // 8. Explicit provider mismatch: gemini with only LITE_* -> both false
      delete process.env.GEMINI_API_KEY;
      process.env.LITE_MODEL_NAME = "lite-model";
      setSettingRaw("aiProvider", "gemini");
      assert.equal(getAppSettings(true).hasEnvAiKey, false);
      assert.equal(isAiConfigured(), false);
    } finally {
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    }
  })
);

test("playAudioUrl stops previous audio playback and settles cleanly on stopAllAudio or play failure", async () => {
  interface MockAudio {
    src: string;
    paused: boolean;
    currentTime: number;
    onended: (() => void) | null;
    onerror: (() => void) | null;
    play: () => Promise<void>;
    pause: () => void;
  }

  const instances: MockAudio[] = [];
  let rejectNextPlay = false;

  class FakeAudio implements MockAudio {
    src: string;
    paused = true;
    currentTime = 1.5;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(url: string) {
      this.src = url;
      instances.push(this);
    }
    play() {
      this.paused = false;
      if (rejectNextPlay) {
        rejectNextPlay = false;
        return Promise.reject(new Error("autoplay blocked"));
      }
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
  }

  const prevAudio = (globalThis as unknown as { Audio?: unknown }).Audio;
  (globalThis as unknown as { Audio?: unknown }).Audio = FakeAudio;

  try {
    let firstResolved = false;
    const p1 = playAudioUrl("blob:first").then(() => {
      firstResolved = true;
    });
    assert.equal(instances.length, 1);
    assert.equal(instances[0].paused, false);

    // Starting second playback must pause/reset the first and resolve p1
    const p2 = playAudioUrl("blob:second");
    await p1;
    assert.equal(firstResolved, true);
    assert.equal(instances[0].paused, true);
    assert.equal(instances[0].currentTime, 0);
    assert.equal(instances.length, 2);
    assert.equal(instances[1].paused, false);

    // Calling stopAllAudio pauses the active playback and resolves p2
    stopAllAudio();
    await p2;
    assert.equal(instances[1].paused, true);
    assert.equal(instances[1].currentTime, 0);

    // Autoplay rejection settles cleanly without throwing
    rejectNextPlay = true;
    await playAudioUrl("blob:blocked");
    assert.equal(instances.length, 3);

    // Empty URL is a safe no-op
    await playAudioUrl("");
    assert.equal(instances.length, 3);
  } finally {
    stopAllAudio();
    if (prevAudio === undefined) {
      delete (globalThis as unknown as { Audio?: unknown }).Audio;
    } else {
      (globalThis as unknown as { Audio?: unknown }).Audio = prevAudio;
    }
  }
});

test("stopAllAudio cleans up even when currentTime setter throws InvalidStateError and playAudioUrl survives sync play throw", async () => {
  class BrokenStateAudio {
    src: string;
    paused = false;
    onended: (() => void) | null = null;
    onerror: (() => void) | null = null;
    private shouldThrowOnPlay: boolean;
    constructor(url: string) {
      this.src = url;
      this.shouldThrowOnPlay = url === "blob:sync-throw";
    }
    set currentTime(_v: number) {
      throw new Error("InvalidStateError");
    }
    pause() {
      this.paused = true;
    }
    play() {
      if (this.shouldThrowOnPlay) {
        throw new Error("sync play error");
      }
      return Promise.resolve();
    }
  }

  const prevAudio = (globalThis as unknown as { Audio?: unknown }).Audio;
  (globalThis as unknown as { Audio?: unknown }).Audio = BrokenStateAudio;
  try {
    let resolved = false;
    const p = playAudioUrl("blob:unloaded").then(() => {
      resolved = true;
    });
    assert.doesNotThrow(() => stopAllAudio());
    await p;
    assert.equal(resolved, true);

    // Synchronous throw inside audio.play() still settles cleanly
    await playAudioUrl("blob:sync-throw");
  } finally {
    stopAllAudio();
    if (prevAudio === undefined) {
      delete (globalThis as unknown as { Audio?: unknown }).Audio;
    } else {
      (globalThis as unknown as { Audio?: unknown }).Audio = prevAudio;
    }
  }
});

test(
  "callLlm credential resolution stays aligned with isAiConfigured() for LITE-only, partial DB override, and tier='brain'",
  withTempDb(async () => {
    const envKeys = [
      "BRAIN_API_URL",
      "BRAIN_API_KEY",
      "BRAIN_MODEL_NAME",
      "LITE_API_URL",
      "LITE_API_KEY",
      "LITE_MODEL_NAME",
      "GEMINI_API_KEY",
    ] as const;
    const savedEnv: Record<string, string | undefined> = {};
    for (const k of envKeys) {
      savedEnv[k] = process.env[k];
      delete process.env[k];
    }

    const calls: Array<{ url: string; model: string; auth: string }> = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body || "{}")) as { model?: string };
      const headers = (init?.headers || {}) as Record<string, string>;
      calls.push({
        url,
        model: body.model || "",
        auth: headers.Authorization || "",
      });
      return new Response(
        JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as typeof fetch;

    try {
      // Only LITE_* configured
      process.env.LITE_API_URL = "https://lite.example.com/v1";
      process.env.LITE_API_KEY = "lite-key";
      process.env.LITE_MODEL_NAME = "lite-model";

      assert.equal(isAiConfigured(), true);
      // Even with tier: "brain", falls back to LITE_* instead of throwing AI_NOT_CONFIGURED
      const res1 = await callLlm([{ role: "user", content: "hi" }], { tier: "brain" });
      assert.equal(res1, "ok");
      assert.equal(calls.at(-1)?.url, "https://lite.example.com/v1/chat/completions");
      assert.equal(calls.at(-1)?.model, "lite-model");

      // Partial DB override (only modelName set, no apiKey) still falls back to LITE_*
      setSettingRaw("modelName", "incomplete-custom-model");
      assert.equal(isAiConfigured(), true);
      const res2 = await callLlm([{ role: "user", content: "hi" }]);
      assert.equal(res2, "ok");
      assert.equal(calls.at(-1)?.model, "lite-model");

      // Complete custom DB override (both modelName & apiKey) takes precedence over LITE_*
      setSettingRaw("apiKey", "custom-key");
      const res3 = await callLlm([{ role: "user", content: "hi" }]);
      assert.equal(res3, "ok");
      assert.equal(calls.at(-1)?.model, "incomplete-custom-model");
      assert.equal(calls.at(-1)?.auth, "Bearer custom-key");
    } finally {
      globalThis.fetch = prevFetch;
      for (const k of envKeys) {
        if (savedEnv[k] === undefined) delete process.env[k];
        else process.env[k] = savedEnv[k];
      }
    }
  })
);
