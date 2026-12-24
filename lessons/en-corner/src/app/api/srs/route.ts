import { NextRequest, NextResponse } from "next/server";
import { createSrsCard, listSrsCards } from "@/lib/db";
import type { SrsCard } from "@/lib/types";

export async function GET(req: NextRequest) {
  try {
    const filter = req.nextUrl.searchParams.get("filter") === "due" ? "due" : "all";
    const cards = listSrsCards(filter);
    const dueCards = filter === "due" ? cards : listSrsCards("due");
    return NextResponse.json({
      cards,
      dueCount: dueCards.length,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load SRS cards" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      front: string;
      back: string;
      exampleEn?: string;
      exampleZh?: string;
      note?: string;
      cardType?: SrsCard["cardType"];
      sourcePackId?: string;
      sourcePackTitle?: string;
    };
    if (!body.front?.trim() || !body.back?.trim()) {
      return NextResponse.json({ error: "front and back are required" }, { status: 400 });
    }
    const card = createSrsCard(body);
    return NextResponse.json({ card }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save card" },
      { status: 500 }
    );
  }
}
