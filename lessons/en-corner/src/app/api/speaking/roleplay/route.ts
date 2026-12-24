import { NextRequest, NextResponse } from "next/server";
import { getPackById } from "@/lib/db";
import { continueRoleplay } from "@/lib/ai";
import type { RoleplayMessage } from "@/lib/types";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      packId: string;
      history: RoleplayMessage[];
      userText: string;
    };
    const pack = getPackById(body.packId);
    if (!pack) {
      return NextResponse.json({ error: "Pack not found" }, { status: 404 });
    }
    const userText = body.userText?.trim();
    if (!userText) {
      return NextResponse.json({ error: "Empty reply" }, { status: 400 });
    }

    const result = await continueRoleplay(pack, body.history || [], userText);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Roleplay failed" },
      { status: 500 }
    );
  }
}
