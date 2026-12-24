import { NextRequest, NextResponse } from "next/server";
import {
  getOrCreateDailyProgress,
  getRecommendedTodayPack,
  listPacks,
  saveCustomPack,
} from "@/lib/db";
import { generateCustomPack } from "@/lib/ai";
import type { CefrLevel, PackCategory } from "@/lib/types";

export async function GET() {
  try {
    const packs = listPacks();
    const todayPack = getRecommendedTodayPack();
    const todayProgress = getOrCreateDailyProgress(todayPack.id);
    return NextResponse.json({
      packs,
      todayPack,
      todayProgress,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load packs" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      topic?: string;
      level?: CefrLevel;
      category?: PackCategory;
    };
    const topic = body.topic?.trim();
    if (!topic || topic.length < 3) {
      return NextResponse.json({ error: "请输入至少 3 个字的真实场景需求" }, { status: 400 });
    }

    const level: CefrLevel = body.level || "B2";
    const category: PackCategory = body.category || "custom";

    const generated = await generateCustomPack({ topic, level, category });
    const saved = saveCustomPack(generated);
    const progress = getOrCreateDailyProgress(saved.id);

    return NextResponse.json({ pack: saved, progress }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "生成自定义主题包失败" },
      { status: 500 }
    );
  }
}
