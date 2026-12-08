import type { GarminOAuthTokens } from '../interface'
import { GarminAdapter } from './adapter'
import type { GarminUploadWindow } from './oauth-client'

export const GARMIN_DATASETS = ['activities','sleep','daily'] as const
export type GarminDataset = typeof GARMIN_DATASETS[number]

export function getGarminDataset(tokens:GarminOAuthTokens,dataset:GarminDataset,window:GarminUploadWindow,signal:AbortSignal) {
  return new GarminAdapter().getDataset(tokens,dataset,window,signal)
}
