import type { Dataset } from '../types';
import raw from './seed.json?raw';

/** Bundled illustrative sample data (see scripts/generate-seed.ts). */
export const DATASET: Dataset = JSON.parse(raw) as Dataset;
