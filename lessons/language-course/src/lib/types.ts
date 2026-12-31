export type PackCategory = "workplace" | "tech" | "daily" | "custom";
export type CefrLevel = "B1" | "B1+" | "B2" | "B2+";

export interface ListeningSpeaker {
  name: string;
  role: string;
  voice: string; // e.g. en_female_anna_mars_bigtts | en_male_adam_mars_bigtts
}

export interface ListeningLine {
  id: string;
  speaker: string;
  en: string;
  zh: string;
  pronunciationTip?: string;
  keyChunk?: string;
}

export interface ComprehensionQuestion {
  id: string;
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
}

export interface DictationBlank {
  id: string;
  lineId: string;
  before: string;
  targetChunk: string;
  after: string;
  hintZh: string;
}

export interface KeyExpression {
  id: string;
  phrase: string;
  phonetic: string;
  meaningZh: string;
  nuanceZh: string;
  chinglishAvoid: string;
  exampleEn: string;
  exampleZh: string;
  shadowTarget?: boolean;
}

export interface ShadowPrompt {
  id: string;
  text: string;
  focusNote: string;
  phoneticTip: string;
}

export interface RoleplayConfig {
  partnerName: string;
  partnerRole: string;
  userRole: string;
  scenarioSetup: string;
  openingLine: string;
  openingZh: string;
  targetExpressions: string[];
  suggestedTurns: number;
  fallbackReplies: string[];
}

export interface WritingPromptConfig {
  promptTitle: string;
  promptEn: string;
  promptZh: string;
  contextHint: string;
  targetPhrases: string[];
  sampleGood: string;
  sampleNative: string;
  samplePro: string;
}

export interface PackContent {
  listening: {
    setting: string;
    speakers: ListeningSpeaker[];
    lines: ListeningLine[];
    comprehensionQuestions: ComprehensionQuestion[];
    dictationBlanks: DictationBlank[];
  };
  expressions: KeyExpression[];
  speaking: {
    shadowPrompts: ShadowPrompt[];
    roleplay: RoleplayConfig;
  };
  writing: WritingPromptConfig;
}

export interface ThemePack {
  id: string;
  slug: string;
  title: string;
  titleZh: string;
  category: PackCategory;
  level: CefrLevel;
  durationMin: number;
  summary: string;
  contextNote: string;
  isSeed: boolean;
  sortOrder: number;
  content: PackContent;
  createdAt: string;
}

export interface ListeningState {
  step: 1 | 2 | 3;
  answers: Record<string, number>;
  dictationInputs: Record<string, string>;
  dictationChecked: boolean;
  score: number;
}

export interface RoleplayMessage {
  role: "assistant" | "user";
  content: string;
  zhHint?: string;
  quickTip?: string;
}

export interface SpeakingFeedback {
  overallScore: number;
  fluencyNote: string;
  strengths: string[];
  corrections: Array<{
    original: string;
    improved: string;
    reasonZh: string;
  }>;
  nativeUpgrades: Array<{
    phrase: string;
    meaningZh: string;
    usageExample: string;
  }>;
}

export interface SpeakingState {
  shadowCompleted: Record<string, { transcript: string; score: number }>;
  messages: RoleplayMessage[];
  feedback?: SpeakingFeedback;
}

export interface WritingCritique {
  score: number;
  summaryZh: string;
  correctedVersion: string;
  nativeVersion: string;
  proVersion: string;
  highlights: Array<{
    original: string;
    issueZh: string;
    better: string;
  }>;
  takeawayCards: Array<{
    front: string;
    back: string;
    exampleEn: string;
    note: string;
    cardType: "mistake" | "writing" | "expression";
  }>;
}

export interface WritingState {
  draft: string;
  critique?: WritingCritique;
}

export interface DailyProgress {
  date: string;
  packId: string;
  listeningDone: boolean;
  expressionsDone: boolean;
  speakingDone: boolean;
  writingDone: boolean;
  reviewDone: boolean;
  quietMode: boolean;
  checkedIn: boolean;
  minutesSpent: number;
  listeningState: ListeningState;
  speakingState: SpeakingState;
  writingState: WritingState;
  updatedAt: string;
}

export interface SrsCard {
  id: string;
  front: string;
  back: string;
  exampleEn: string;
  exampleZh: string;
  note: string;
  cardType: "expression" | "mistake" | "writing" | "vocab";
  sourcePackId: string;
  sourcePackTitle: string;
  state: 0 | 1 | 2 | 3; // 0=New, 1=Learning, 2=Review, 3=Relearning
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  lastReview: string | null;
  createdAt: string;
}

export type FsrsRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy

export interface CheckinDay {
  date: string;
  packId: string | null;
  completedSteps: number;
  minutesSpent: number;
  quietMode: boolean;
  usedFreeze: boolean;
  listeningScore: number;
  speakingScore: number;
  writingScore: number;
  reviewCount: number;
}

export interface StudyHistoryItem {
  id: number;
  date: string;
  packId: string;
  packTitle: string;
  packTitleZh: string;
  packCategory: PackCategory;
  packLevel: CefrLevel;
  completedSteps: number;
  checkedIn: boolean;
  quietMode: boolean;
  minutesSpent: number;
  listeningDone: boolean;
  expressionsDone: boolean;
  speakingDone: boolean;
  writingDone: boolean;
  reviewDone: boolean;
  listeningState: ListeningState;
  speakingState: SpeakingState;
  writingState: WritingState;
  updatedAt: string;
}

export interface DailyVocabWordState {
  wordId: string;
  word: string;
  phonetic: string;
  pos: string;
  meaningZh: string;
  collocation: string;
  exampleEn: string;
  exampleZh: string;
  readDone: boolean;
  spellDone: boolean;
  spellAttempts: number;
  missed: boolean;
}

export interface DailyVocabSession {
  date: string;
  words: DailyVocabWordState[];
  completedCount: number;
  done: boolean;
  updatedAt: string;
}

export interface AppSettings {
  aiProvider: "openai_compatible" | "gemini";
  apiUrl: string;
  apiKey: string;
  modelName: string;
  geminiApiKey: string;
  geminiModelName: string;
  ttsProvider: "volcano" | "openai" | "browser";
  ttsVoicePrimary: string;
  ttsVoiceSecondary: string;
  defaultPlaybackRate: number;
  dailyGoalMinutes: number;
  quietModeDefault: boolean;
  autoGenerateDaily: boolean;
  passcodeEnabled: boolean;
  hasEnvAiKey: boolean;
  hasEnvTts: boolean;
  streakFreezesLeft: number;
}
