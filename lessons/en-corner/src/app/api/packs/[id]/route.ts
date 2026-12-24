import { NextRequest, NextResponse } from "next/server";
import { getOrCreateDailyProgress, getPackById } from "@/lib/db";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const pack = getPackById(id);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const progress = getOrCreateDailyProgress(pack.id);
    return NextResponse.json({ pack, progress });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to fetch pack" },
      { status: 500 }
    );
  }
}
