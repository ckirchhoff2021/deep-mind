import { LanguageCourseApp } from "@/components/LanguageCourseApp";
import {
  getAppSettings,
  getDashboardData,
  getOrCreateDailyProgress,
  getOrCreateDailyVocab,
  getRecommendedTodayPack,
  listPacks,
  listSrsCards,
  listStudyHistory,
} from "@/lib/db";
import { VOICE_OPTIONS } from "@/lib/tts";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const packs = listPacks();
  const todayPack = getRecommendedTodayPack();
  const todayProgress = getOrCreateDailyProgress(todayPack.id);
  const dailyVocab = getOrCreateDailyVocab();
  const cards = listSrsCards("all");
  const dueCards = listSrsCards("due");
  const dashboard = getDashboardData();
  const history = listStudyHistory(60);
  const settings = getAppSettings(true);

  return (
    <LanguageCourseApp
      initial={{
        packs,
        todayPack,
        todayProgress,
        dailyVocab,
        cards,
        dueCards,
        dashboard,
        history,
        settings,
        voices: VOICE_OPTIONS,
      }}
    />
  );
}
