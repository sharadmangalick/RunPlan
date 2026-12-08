export const STRAVA_RETIREMENT_MESSAGE = 'Strava integration has been retired. Connect Garmin to receive plans based on current data. Your saved goals and training history are unchanged.'

export function isSupportedConnection(platform:string):platform is 'garmin' {
  return platform === 'garmin'
}
