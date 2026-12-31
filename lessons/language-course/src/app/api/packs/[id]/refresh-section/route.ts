import { NextRequest, NextResponse } from "next/server";
import { getPackById, updatePackSection } from "@/lib/db";
import { isAiConfigured, refreshPackSection } from "@/lib/ai";
import type { RefreshableSection } from "@/lib/types";

const VALID_SECTIONS = new Set<RefreshableSection>([
  "listening",
  "reading",
  "expressions",
  "speaking",
  "writing",
]);

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as {
      section?: string;
      focusHint?: string;
    };

    const section = body.section as RefreshableSection | undefined;
    if (!section || !VALID_SECTIONS.has(section)) {
      return NextResponse.json(
        { error: "Invalid section. Expected listening, reading, expressions, speaking, or writing." },
        { status: 400 }
      );
    }

    const pack = getPackById(id);
    if (!pack) {
      return NextResponse.json({ error: "Theme pack not found" }, { status: 404 });
    }

    if (!isAiConfigured()) {
      return NextResponse.json(
        { error: "请先在「设置」中配置 AI API Key 后再一键刷新本小节内容。" },
        { status: 400 }
      );
    }

    const freshSection = await refreshPackSection(pack, section, body.focusHint?.trim());
    const result = updatePackSection(pack.id, section, freshSection);

    return NextResponse.json({
      pack: result.pack,
      progress: result.progress,
      refreshedSection: section,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "刷新本小节失败，请稍后重试" },
      { status: 500 }
    );
  }
}
