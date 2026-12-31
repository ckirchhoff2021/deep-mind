import { NextRequest, NextResponse } from "next/server";
import { getPackById } from "@/lib/db";
import { evaluateSpeaking } from "@/lib/ai";
import type { RoleplayMessage } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      packId: string;
      messages: RoleplayMessage[];
      shadowScores?: number[];
    };
    const pack = getPackById(body.packId);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const result = await evaluateSpeaking(pack, body.messages || [], body.shadowScores || []);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Evaluation failed" },
      { status: 500 }
    );
  }
}
