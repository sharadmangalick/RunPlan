import { afterEach,describe,expect,it,vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('privacy-minimal plan usage analytics',() => {
  it('queues identification and plan outcomes before the analytics script loads, without health or plan details',async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','G-TEST')
    const browser = { dataLayer:[] as unknown[] }
    vi.stubGlobal('window',browser)
    const analytics = await import('../analytics')
    analytics.identifyAnalyticsUser('synthetic-user')
    analytics.trackPlanViewed('onboarding')
    analytics.trackPlanLoadFailed('dashboard')
    expect(browser.dataLayer.map(command=>Array.from(command as IArguments))).toEqual([
      ['config','G-TEST',{ user_id:'synthetic-user',send_page_view:false }],
      ['event','plan_viewed',{ surface:'onboarding' }],
      ['event','plan_load_failed',{ surface:'dashboard' }],
    ])
  })
  it('uses the existing analytics function without replacing its queue',async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','G-TEST')
    const gtag = vi.fn(),dataLayer = ['existing command']
    const browser = { gtag,dataLayer }
    vi.stubGlobal('window',browser)
    const { trackPlanViewed } = await import('../analytics')
    trackPlanViewed('dashboard')
    expect(gtag).toHaveBeenCalledWith('event','plan_viewed',{ surface:'dashboard' })
    expect(browser.dataLayer).toBe(dataLayer)
    expect(browser.gtag).toBe(gtag)
  })
  it('does not create analytics state when measurement is not configured',async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','')
    const browser = {}
    vi.stubGlobal('window',browser)
    const { trackPlanViewed,identifyAnalyticsUser } = await import('../analytics')
    identifyAnalyticsUser('synthetic-user')
    trackPlanViewed('dashboard')
    expect(browser).toEqual({})
  })
  it('does not access browser state during server rendering',async () => {
    vi.stubEnv('NEXT_PUBLIC_GA_MEASUREMENT_ID','G-TEST')
    vi.stubGlobal('window',undefined)
    const { trackPlanViewed } = await import('../analytics')
    expect(()=>trackPlanViewed('dashboard')).not.toThrow()
  })
})
