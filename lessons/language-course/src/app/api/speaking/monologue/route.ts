import { NextRequest, NextResponse } from "next/server";
import { getPackById } from "@/lib/db";
import { evaluateMonologue } from "@/lib/ai";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { packId?: string; transcript?: string };
    if (!body.packId || !body.transcript?.trim()) {
      return NextResponse.json(
        { error: "packId and transcript are required" },
        { status: 400 }
      );
    }
    const pack = getPackById(body.packId);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const result = await evaluateMonologue(pack, body.transcript.trim());
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "独白点评失败" },
      { status: 500 }
    );
  }
}
