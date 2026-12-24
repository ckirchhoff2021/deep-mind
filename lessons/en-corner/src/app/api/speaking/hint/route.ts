import { NextRequest, NextResponse } from "next/server";
import { getPackById } from "@/lib/db";
import { generateSpeakingHints } from "@/lib/ai";
import type { RoleplayMessage } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      packId: string;
      messages: RoleplayMessage[];
    };
    const pack = getPackById(body.packId);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const hints = await generateSpeakingHints(pack, body.messages || []);
    return NextResponse.json({ hints });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Hint failed" },
      { status: 500 }
    );
  }
}
