'use client'

import { useEffect,useRef,type ReactNode } from 'react'
import { trackPlanViewed,type PlanSurface } from '@/lib/analytics'

interface PlanViewTrackerProps {
  surface:PlanSurface
  enabled?:boolean
  className?:string
  children:ReactNode
}

export default function PlanViewTracker({ surface,enabled = true,className,children }:PlanViewTrackerProps) {
  const content = useRef<HTMLDivElement>(null)
  const trackedSurface = useRef<PlanSurface | null>(null)

  useEffect(() => {
    if (!enabled || !content.current || trackedSurface.current === surface) return
    let active = true
    const observer = new IntersectionObserver(entries => {
      if (active && trackedSurface.current !== surface && entries.some(entry => entry.isIntersecting && entry.intersectionRatio >= 0.01)) {
        trackedSurface.current = surface
        trackPlanViewed(surface)
        observer.disconnect()
      }
    },{ threshold:0.01 })
    observer.observe(content.current)
    return () => { active = false;observer.disconnect() }
  },[surface,enabled])

  return <div ref={content} className={className}>{children}</div>
}
