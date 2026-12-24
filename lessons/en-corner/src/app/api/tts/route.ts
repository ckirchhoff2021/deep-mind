import { NextRequest, NextResponse } from "next/server";
import { synthesizeSpeech } from "@/lib/tts";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      text: string;
      voice?: string;
      speed?: number;
    };
    const result = await synthesizeSpeech({
      text: body.text || "",
      voice: body.voice,
      speed: body.speed,
    });

    if (result.audioBuffer) {
      return new NextResponse(new Uint8Array(result.audioBuffer), {
        status: 200,
        headers: {
          "Content-Type": result.contentType || "audio/mpeg",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    return NextResponse.json({
      fallback: "browser",
      reason: result.reason || "tts_unavailable",
    });
  } catch (err) {
    return NextResponse.json({
      fallback: "browser",
      reason: err instanceof Error ? err.message : "error",
    });
  }
}
