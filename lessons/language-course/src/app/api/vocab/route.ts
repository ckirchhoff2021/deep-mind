import { NextRequest, NextResponse } from "next/server";
import {
  getAllSeenVocabWords,
  getAppSettings,
  getOrCreateDailyVocab,
  pickNextVocabFromBank,
  replaceDailyVocabWords,
  updateDailyVocab,
} from "@/lib/db";
import { generateFreshVocabBatch, isAiConfigured } from "@/lib/ai";
import type { DailyVocabWordState } from "@/lib/types";

export async function GET() {
  try {
    const session = getOrCreateDailyVocab();
    return NextResponse.json({ session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load daily vocab" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as { words: DailyVocabWordState[] };
    if (!Array.isArray(body.words)) {
      return NextResponse.json({ error: "words array is required" }, { status: 400 });
    }
    const session = updateDailyVocab(body.words);
    return NextResponse.json({ session });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update daily vocab" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      mode?: "ai" | "bank";
      topicContext?: string;
      count?: number;
    };
    const settings = getAppSettings(true);
    const count = body.count ?? settings.dailyVocabCount ?? 12;
    const seen = getAllSeenVocabWords();

    if (body.mode !== "bank" && isAiConfigured()) {
      try {
        const aiWords = await generateFreshVocabBatch(Array.from(seen), {
          count,
          topicContext: body.topicContext,
          level: settings.preferredLevel,
        });
        const session = replaceDailyVocabWords(aiWords);
        return NextResponse.json({ session, source: "ai" });
      } catch {
        // Fall through to bank if AI fails
      }
    }

    const currentSession = getOrCreateDailyVocab();
    const currentBatchWords = new Set(currentSession.words.map((w) => w.word.toLowerCase()));
    const nextBatch = pickNextVocabFromBank(seen, count, currentBatchWords);
    const session = replaceDailyVocabWords(nextBatch);
    return NextResponse.json({ session, source: "bank" });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to refresh daily vocab" },
      { status: 500 }
    );
  }
}
