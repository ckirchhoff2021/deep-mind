import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getAppSettings } from "./db";

const AUDIO_CACHE_DIR = path.join(process.cwd(), "data", "audio-cache");

export const VOICE_OPTIONS = [
  { id: "en_female_anna_mars_bigtts", label: "Anna (US Female · Clear & Warm)" },
  { id: "en_male_adam_mars_bigtts", label: "Adam (US Male · Natural Workplace)" },
  { id: "en_female_sarah_mars_bigtts", label: "Sarah (US Female · Conversational)" },
  { id: "en_male_smith_mars_bigtts", label: "Smith (Male · Calm Technical)" },
  { id: "en_female_emily_mars_bigtts", label: "Emily (Female · Crisp Executive)" },
  { id: "en_male_jackson_mars_bigtts", label: "Jackson (Male · Friendly Peer)" },
  { id: "ICL_en_male_cc_alastor_tob", label: "Alastor (UK Male · British Accent)" },
];

export interface TtsResult {
  audioBuffer?: Buffer;
  contentType?: string;
  fallback?: "browser";
  reason?: string;
}

export async function synthesizeSpeech(input: {
  text: string;
  voice?: string;
  speed?: number;
}): Promise<TtsResult> {
  const settings = getAppSettings(false);
  const text = input.text.trim();
  if (!text) return { fallback: "browser", reason: "empty_text" };

  const voice = input.voice || settings.ttsVoicePrimary || "en_female_anna_mars_bigtts";
  const speed = Math.min(1.5, Math.max(0.7, Number(input.speed ?? 1.0)));

  if (settings.ttsProvider === "browser") {
    return { fallback: "browser", reason: "user_preference" };
  }

  // Check disk cache first so replays are zero-latency and free
  fs.mkdirSync(AUDIO_CACHE_DIR, { recursive: true });
  const cacheKey = crypto
    .createHash("sha256")
    .update(`${settings.ttsProvider}|${voice}|${speed.toFixed(2)}|${text}`)
    .digest("hex")
    .slice(0, 24);
  const cacheFile = path.join(AUDIO_CACHE_DIR, `${cacheKey}.mp3`);

  if (fs.existsSync(cacheFile)) {
    return {
      audioBuffer: fs.readFileSync(cacheFile),
      contentType: "audio/mpeg",
    };
  }

  // Volcano Openspeech BigTTS (reused from research-cli)
  const appid = process.env.TTS_APPID;
  const accessToken = process.env.TTS_ACCESS_TOKEN;
  const cluster = process.env.TTS_CLUSTER || "volcano_tts";
  const host = process.env.TTS_HOST || "openspeech.bytedance.com";
  const uid = process.env.TTS_UID || "language-course-user";

  if (settings.ttsProvider === "volcano" && appid && accessToken && host) {
    try {
      const res = await fetch(`https://${host}/api/v1/tts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer;${accessToken}`,
        },
        body: JSON.stringify({
          app: {
            appid,
            token: "access_token",
            cluster,
          },
          user: { uid },
          audio: {
            voice_type: voice,
            encoding: "mp3",
            speed_ratio: speed,
            volume_ratio: 1.0,
            pitch_ratio: 1.0,
          },
          request: {
            reqid: crypto.randomUUID(),
            text,
            text_type: "plain",
            operation: "query",
            with_frontend: 1,
            frontend_type: "unitTson",
          },
        }),
        signal: AbortSignal.timeout(20000),
      });

      if (res.ok) {
        const json = (await res.json()) as { data?: string; message?: string; code?: number };
        if (json.data) {
          const buf = Buffer.from(json.data, "base64");
          fs.writeFileSync(cacheFile, buf);
          return { audioBuffer: buf, contentType: "audio/mpeg" };
        }
      }
    } catch {
      // Fall through to browser Web Speech fallback gracefully
    }
  }

  return { fallback: "browser", reason: "tts_unavailable" };
}
