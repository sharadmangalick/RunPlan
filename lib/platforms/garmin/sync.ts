import type { GarminOAuthTokens } from '../interface'
import { GarminAdapter } from './adapter'
import { GarminOAuthClient,type GarminUploadWindow } from './oauth-client'

export const GARMIN_DATASETS = ['activities','sleep','daily'] as const
export type GarminDataset = typeof GARMIN_DATASETS[number]

export async function verifyGarminSyncIdentity(tokens:GarminOAuthTokens,expected:string,signal:AbortSignal) {
  const actual = await new GarminOAuthClient(tokens.access_token).getUserId(signal)
  if (actual !== expected) throw new Error('Garmin credentials do not match verified sync routing')
}

export function getGarminDataset(tokens:GarminOAuthTokens,dataset:GarminDataset,window:GarminUploadWindow,signal:AbortSignal) {
  return new GarminAdapter().getDataset(tokens,dataset,window,signal)
}
