export type PlanSurface = 'dashboard' | 'onboarding'

const measurementId = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID

function getAnalytics() {
  if (!measurementId || typeof window === 'undefined') return
  const queue = window.dataLayer || []
  window.dataLayer = queue
  window.gtag = window.gtag || function () { queue.push(arguments) }
  return window.gtag
}

export function identifyAnalyticsUser(userId:string) {
  if (measurementId) getAnalytics()?.('config',measurementId,{ user_id:userId,send_page_view:false })
}

export function trackPlanViewed(surface:PlanSurface) {
  getAnalytics()?.('event','plan_viewed',{ surface })
}

export function trackPlanLoadFailed(surface:PlanSurface) {
  getAnalytics()?.('event','plan_load_failed',{ surface })
}
