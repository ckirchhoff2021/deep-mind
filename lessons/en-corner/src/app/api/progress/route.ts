import { NextRequest, NextResponse } from "next/server";
import {
  getOrCreateDailyProgress,
  getRecommendedTodayPack,
  updateDailyProgress,
} from "@/lib/db";
import type { DailyProgress } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const packId = req.nextUrl.searchParams.get("packId") || getRecommendedTodayPack().id;
    const progress = getOrCreateDailyProgress(packId);
    return NextResponse.json({ progress });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load progress" },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      packId: string;
      patch: Partial<Omit<DailyProgress, "date" | "packId" | "updatedAt">>;
    };
    if (!body.packId) {
      return NextResponse.json({ error: "packId is required" }, { status: 400 });
    }
    const progress = updateDailyProgress(body.packId, body.patch || {});
    return NextResponse.json({ progress });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update progress" },
      { status: 500 }
    );
  }
}
