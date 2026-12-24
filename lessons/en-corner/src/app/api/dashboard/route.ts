import { NextRequest, NextResponse } from "next/server";
import { applyStreakFreeze, getDashboardData } from "@/lib/db";

export async function GET() {
  try {
    return NextResponse.json(getDashboardData());
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load dashboard" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { date?: string };
    const result = applyStreakFreeze(body.date);
    return NextResponse.json({
      ...result,
      dashboard: getDashboardData(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to apply streak freeze" },
      { status: 500 }
    );
  }
}
