import type { FsrsRating, SrsCard } from "./types";

/**
 * Clean FSRS-4.5 inspired spaced repetition scheduler.
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy.
 */

const W = [
  0.4, 0.6, 2.4, 5.8, // initial stability for Again, Hard, Good, Easy
  4.93, 0.94, 0.86, 0.01,
  1.49, 0.14, 0.94,
  2.18, 0.05, 0.34, 1.26,
  0.29, 2.61,
];

const REQUEST_RETENTION = 0.9;
const DECAY = -0.5;
const FACTOR = Math.pow(0.9, 1 / DECAY) - 1; // 19/81

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 24 * 60 * 60 * 1000);
}

function nextInterval(stability: number): number {
  const raw = (stability / FACTOR) * (Math.pow(REQUEST_RETENTION, 1 / DECAY) - 1);
  return Math.max(1, Math.round(raw));
}

function forgettingCurve(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

function initDifficulty(rating: FsrsRating): number {
  return clamp(W[4] - (rating - 3) * W[5], 1, 10);
}

function nextDifficulty(d: number, rating: FsrsRating): number {
  const nextD = d - W[6] * (rating - 3);
  const meanReverted = W[7] * initDifficulty(3) + (1 - W[7]) * nextD;
  return clamp(meanReverted, 1, 10);
}

function nextRecallStability(d: number, s: number, r: number, rating: FsrsRating): number {
  const hardPenalty = rating === 2 ? W[15] : 1;
  const easyBonus = rating === 4 ? W[16] : 1;
  return (
    s *
    (1 +
      Math.exp(W[8]) *
        (11 - d) *
        Math.pow(s, -W[9]) *
        (Math.exp((1 - r) * W[10]) - 1) *
        hardPenalty *
        easyBonus)
  );
}

function nextForgetStability(d: number, s: number, r: number): number {
  return (
    W[11] *
    Math.pow(d, -W[12]) *
    (Math.pow(s + 1, W[13]) - 1) *
    Math.exp((1 - r) * W[14])
  );
}

export interface FsrsResult {
  state: 0 | 1 | 2 | 3;
  due: string;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  lastReview: string;
  label: string;
}

export function scheduleFsrs(card: SrsCard, rating: FsrsRating, now = new Date()): FsrsResult {
  const last = card.lastReview ? new Date(card.lastReview) : now;
  const elapsedDays =
    card.state === 0
      ? 0
      : Math.max(0, Math.round((now.getTime() - last.getTime()) / (24 * 60 * 60 * 1000)));

  let stability = card.stability;
  let difficulty = card.difficulty;
  let state = card.state;
  let lapses = card.lapses;
  const reps = card.reps + 1;

  let dueDate: Date;
  let scheduledDays = 0;
  let label = "";

  if (card.state === 0) {
    // New card
    stability = W[rating - 1];
    difficulty = initDifficulty(rating);
    if (rating === 1) {
      state = 1;
      dueDate = addMinutes(now, 5);
      label = "5 分钟后";
    } else if (rating === 2) {
      state = 1;
      dueDate = addMinutes(now, 15);
      label = "15 分钟后";
    } else if (rating === 3) {
      state = 2;
      scheduledDays = Math.max(1, nextInterval(stability));
      dueDate = addDays(now, scheduledDays);
      label = `${scheduledDays} 天后`;
    } else {
      state = 2;
      scheduledDays = Math.max(4, nextInterval(stability));
      dueDate = addDays(now, scheduledDays);
      label = `${scheduledDays} 天后`;
    }
  } else {
    const r = forgettingCurve(elapsedDays, Math.max(0.1, stability));
    difficulty = nextDifficulty(difficulty, rating);

    if (rating === 1) {
      lapses += 1;
      state = 3;
      stability = Math.max(0.4, nextForgetStability(difficulty, Math.max(0.5, stability), r));
      scheduledDays = 0;
      dueDate = addMinutes(now, 10);
      label = "10 分钟后";
    } else {
      state = 2;
      stability = Math.max(
        0.5,
        nextRecallStability(difficulty, Math.max(0.5, stability), r, rating)
      );
      scheduledDays = nextInterval(stability);
      if (rating === 2) {
        scheduledDays = Math.max(1, Math.min(scheduledDays, Math.max(1, Math.round(card.scheduledDays * 1.2) || 1)));
      } else if (rating === 4) {
        scheduledDays = Math.max(scheduledDays + 1, Math.round(scheduledDays * 1.3));
      }
      dueDate = addDays(now, scheduledDays);
      label = scheduledDays === 1 ? "1 天后" : `${scheduledDays} 天后`;
    }
  }

  return {
    state,
    due: dueDate.toISOString(),
    stability: Number(stability.toFixed(3)),
    difficulty: Number(difficulty.toFixed(3)),
    elapsedDays,
    scheduledDays,
    reps,
    lapses,
    lastReview: now.toISOString(),
    label,
  };
}

export function previewIntervals(card: SrsCard, now = new Date()): Record<FsrsRating, string> {
  return {
    1: scheduleFsrs(card, 1, now).label,
    2: scheduleFsrs(card, 2, now).label,
    3: scheduleFsrs(card, 3, now).label,
    4: scheduleFsrs(card, 4, now).label,
  };
}
