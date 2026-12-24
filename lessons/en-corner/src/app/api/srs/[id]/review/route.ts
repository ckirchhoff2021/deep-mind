import { NextRequest, NextResponse } from "next/server";
import { deleteSrsCard, reviewSrsCard } from "@/lib/db";
import type { FsrsRating } from "@/lib/types";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json()) as { rating: FsrsRating };
    if (![1, 2, 3, 4].includes(body.rating)) {
      return NextResponse.json({ error: "rating must be 1..4" }, { status: 400 });
    }
    const result = reviewSrsCard(id, body.rating);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Review failed" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    deleteSrsCard(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Delete failed" },
      { status: 500 }
    );
  }
}
