import { NextRequest, NextResponse } from "next/server";
import {
  getAppSettings,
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
  { topic: "Explaining a complex technical idea simply to a non-technical stakeholder", category: "workplace", level: "B2" },
  { topic: "Checking in at a hotel abroad and asking for local neighborhood tips", category: "daily", level: "B1+" },
  { topic: "Handling a sudden meeting reschedule or politely declining an unnecessary meeting", category: "workplace", level: "B1+" },
  { topic: "Talking about productivity habits, burnout, and work-life balance with a friend", category: "daily", level: "B2" },
  { topic: "Pitching a small side project or process improvement idea to your manager", category: "workplace", level: "B2" },
  { topic: "Comparing AI tools and developer workflows casually over lunch with colleagues", category: "tech", level: "B2" },
  { topic: "Handling a delayed flight or rebooking a train ticket calmly while traveling", category: "daily", level: "B1+" },
  { topic: "Running a post-incident review without blaming teammates", category: "tech", level: "B2" },
  { topic: "Aligning on product priorities when engineering bandwidth is tight", category: "workplace", level: "B2" },
  { topic: "Ordering specialty coffee and making light small talk at a busy cafe", category: "daily", level: "B1" },
  { topic: "Discussing career growth goals and asking for mentorship in a review", category: "workplace", level: "B2+" },
  { topic: "Reviewing API design trade-offs for backward compatibility", category: "tech", level: "B2+" },
  { topic: "Returning a faulty item at a store or resolving a billing mistake over chat", category: "daily", level: "B1+" },
];

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      category?: PackCategory;
      level?: CefrLevel;
    };
    const settings = getAppSettings(true);
    const existing = listPacks();
    const existingTitles = existing.map((p) => p.title).slice(0, 20).join("; ");

    const preferredCat =
      body.category ||
      (settings.preferredCategory !== "mixed" ? settings.preferredCategory : undefined);

    const interests = settings.customInterests
      .split(/[,，、;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    let topicCore: string;
    let chosenCategory: PackCategory;
    let chosenLevel: CefrLevel = body.level || settings.preferredLevel || "B2";

    if (!body.category && interests.length > 0 && Math.random() < 0.5) {
      const interest = interests[Math.floor(Math.random() * interests.length)];
      topicCore = `A realistic, practical English scenario centered on: ${interest}`;
      chosenCategory = preferredCat || "custom";
    } else {
      const candidates = preferredCat
        ? FRESH_DAILY_SEEDS.filter((s) => s.category === preferredCat)
        : FRESH_DAILY_SEEDS;
      const pool = candidates.length ? candidates : FRESH_DAILY_SEEDS;
      const pick = pool[Math.floor(Math.random() * pool.length)];
      topicCore = pick.topic;
      chosenCategory = body.category || pick.category;
      chosenLevel = body.level || settings.preferredLevel || pick.level;
    }

    const topicPrompt = `${topicCore} (Make it genuinely fresh, engaging, natural ${chosenLevel} English—avoid repeating these existing titles: ${existingTitles})`;

    const generated = await generateCustomPack({
      topic: topicPrompt,
      level: chosenLevel,
      category: chosenCategory,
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
