import { SEED_PACKS_A } from "./seed-packs-a";
import { SEED_PACKS_B } from "./seed-packs-b";
import { SEED_PACKS_C } from "./seed-packs-c";
import type { ThemePack } from "./types";

export const SEED_PACKS: Omit<ThemePack, "createdAt">[] = [
  ...SEED_PACKS_A,
  ...SEED_PACKS_B,
  ...SEED_PACKS_C,
];
