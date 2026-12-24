import { NextRequest, NextResponse } from "next/server";
import { getPackById } from "@/lib/db";
import { critiqueWriting } from "@/lib/ai";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { packId: string; draft: string };
    const pack = getPackById(body.packId);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const draft = body.draft?.trim();
    if (!draft || draft.length < 10) {
      return NextResponse.json({ error: "请先写下至少 1–2 句英文再提交精批" }, { status: 400 });
    }
    const result = await critiqueWriting(pack, draft);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Writing critique failed" },
      { status: 500 }
    );
  }
}
