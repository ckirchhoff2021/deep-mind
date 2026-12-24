import { NextRequest, NextResponse } from "next/server";
import {
  getOrCreateDailyProgress,
  listPacks,
  saveCustomPack,
} from "@/lib/db";
import { generateCustomPack } from "@/lib/ai";
import type { CefrLevel, PackCategory } from "@/lib/types";

const FRESH_DAILY_SEEDS: Array<{ topic: string; category: PackCategory; level: CefrLevel }> = [
  { topic: "Catching up after a long weekend and recommending a good movie or book", category: "daily", level: "B1+" },
  { topic: "Giving constructive feedback to a teammate in a friendly 1-on-1 chat", category: "workplace", level: "B2" },
  { topic: "Asking for time off and handing over your ongoing tasks smoothly", category: "workplace", level: "B1+" },
  { topic: "Explaining a complex idea simply to a non-technical stakeholder", category: "workplace", level: "B2" },
  { topic: "Checking in at a hotel abroad and asking for local neighborhood tips", category: "daily", level: "B1+" },
  { topic: "Handling a sudden meeting reschedule or politely declining an unnecessary meeting", category: "workplace", level: "B1+" },
  { topic: "Talking about productivity habits, burnout, and work-life balance with a friend", category: "daily", level: "B2" },
  { topic: "Pitching a small side project or process improvement idea to your manager", category: "workplace", level: "B2" },
  { topic: "Comparing AI tools and workflows casually over lunch with colleagues", category: "tech", level: "B2" },
  { topic: "Handling a delayed flight or rebooking a train ticket calmly while traveling", category: "daily", level: "B1+" },
];

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      category?: PackCategory;
      level?: CefrLevel;
    };
    const existing = listPacks();
    const existingTitles = existing.map((p) => p.title).slice(0, 20).join("; ");

    const candidates = body.category
      ? FRESH_DAILY_SEEDS.filter((s) => s.category === body.category)
      : FRESH_DAILY_SEEDS;
    const pool = candidates.length ? candidates : FRESH_DAILY_SEEDS;
    const pick = pool[Math.floor(Math.random() * pool.length)];

    const topicPrompt = `${pick.topic} (Make it genuinely fresh, engaging, natural B1-B2 English—avoid repeating these existing titles: ${existingTitles})`;

    const generated = await generateCustomPack({
      topic: topicPrompt,
      level: body.level || pick.level,
      category: body.category || pick.category,
    });
    const saved = saveCustomPack(generated);
    const progress = getOrCreateDailyProgress(saved.id);

    return NextResponse.json({ pack: saved, progress }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "生成今日全新主题包失败" },
      { status: 500 }
    );
  }
}
