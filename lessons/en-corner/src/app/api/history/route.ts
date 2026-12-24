import { NextResponse } from "next/server";
import { listStudyHistory } from "@/lib/db";

export async function GET() {
  try {
    const history = listStudyHistory(60);
    return NextResponse.json({ history });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load history" },
      { status: 500 }
    );
  }
}
