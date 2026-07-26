'use client'

import Link from 'next/link'
import { useState, useEffect } from 'react'
import { GarminLogo, StravaLogo } from '@/components/LandingPage/PlatformLogos'
import FeaturesSection from '@/components/LandingPage/FeaturesSection'
import SampleWeekComparison from '@/components/LandingPage/SampleWeekComparison'
import EmailPreviewSection from '@/components/LandingPage/EmailPreviewSection'
import PrivacySection from '@/components/LandingPage/PrivacySection'
import FAQSection from '@/components/LandingPage/FAQSection'
import { trackCTAClick } from '@/components/GoogleAnalytics'

export default function HomePage() {
  const [showStickyHeader, setShowStickyHeader] = useState(false)

  useEffect(() => {
    const handleScroll = () => {
      setShowStickyHeader(window.scrollY > 600)
    }

    window.addEventListener('scroll', handleScroll)
    return () => window.removeEventListener('scroll', handleScroll)
  }, [])

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900 overflow-hidden">
      {/* Sticky Header */}
      <div
        className={`fixed top-0 left-0 right-0 bg-slate-900/95 backdrop-blur-md border-b border-purple-500/20 shadow-sm z-50 py-3 px-6 transition-transform duration-300 ${
          showStickyHeader ? 'translate-y-0' : '-translate-y-full'
        }`}
      >
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-2xl">🏃‍♂️</span>
            <span className="text-white font-semibold">RunPlan</span>
          </div>
          <Link
            href="/signup"
            onClick={() => trackCTAClick('sticky_header')}
            className="bg-gradient-to-r from-orange-500 to-pink-500 text-white px-5 py-2 rounded-full font-semibold text-sm hover:from-orange-600 hover:to-pink-600 transition-all shadow-md hover:shadow-lg"
          >
            Start Free
          </Link>
        </div>
      </div>

      {/* Animated Background */}
      <div className="fixed inset-0 -z-10">
        <div className="absolute top-0 -left-4 w-96 h-96 bg-purple-600 rounded-full mix-blend-screen filter blur-3xl opacity-20 animate-blob"></div>
        <div className="absolute top-0 -right-4 w-96 h-96 bg-orange-500 rounded-full mix-blend-screen filter blur-3xl opacity-15 animate-blob animation-delay-2000"></div>
        <div className="absolute -bottom-8 left-20 w-96 h-96 bg-pink-600 rounded-full mix-blend-screen filter blur-3xl opacity-20 animate-blob animation-delay-4000"></div>
        <div className="absolute bottom-20 right-20 w-96 h-96 bg-blue-600 rounded-full mix-blend-screen filter blur-3xl opacity-15 animate-blob animation-delay-6000"></div>
      </div>

      {/* Header */}
      <header className="relative z-10">
        <div className="max-w-6xl mx-auto px-6 py-6 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-orange-400 via-pink-500 to-purple-600 flex items-center justify-center shadow-md">
              <span className="text-xl">🏃‍♂️</span>
            </div>
            <span className="text-xl font-bold text-white">RunPlan</span>
          </div>
          <div className="flex items-center gap-4">
            <Link href="/integrations" className="text-slate-300 hover:text-white transition-colors font-medium">
              Integrations
            </Link>
            <Link href="/about" className="text-slate-300 hover:text-white transition-colors font-medium">
              About
            </Link>
            <Link href="/login" className="text-slate-300 hover:text-white transition-colors font-medium">
              Log In
            </Link>
            <Link href="/signup" className="bg-gradient-to-r from-orange-500 to-pink-500 text-white px-5 py-2.5 rounded-full font-semibold hover:from-orange-600 hover:to-pink-600 transition-all hover:scale-105 shadow-md hover:shadow-lg">
              Get Started
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative z-10 pt-16 pb-24 px-6">
        <div className="max-w-5xl mx-auto text-center">
          {/* Platform Badges */}
          <div className="flex justify-center items-center gap-4 mb-8">
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-sm border-2 border-blue-400/30 rounded-full px-4 py-2 shadow-md">
              <GarminLogo className="w-6 h-6" />
              <span className="text-white font-medium text-sm">Garmin Connect&#8482;</span>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
              </span>
            </div>
            <div className="flex items-center gap-2 bg-white/10 backdrop-blur-sm border-2 border-orange-400/30 rounded-full px-4 py-2 shadow-md">
              <div className="w-6 h-6 bg-[#FC4C02] rounded-full flex items-center justify-center">
                <StravaLogo className="w-3.5 h-3.5 text-slate-900" />
              </div>
              <span className="text-white font-medium text-sm">Strava</span>
              <span className="relative flex h-2 w-2">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500"></span>
              </span>
            </div>
          </div>

          <h1 className="text-5xl md:text-7xl font-bold mb-6 leading-tight">
            <span className="bg-gradient-to-r from-orange-400 via-pink-400 to-purple-400 bg-clip-text text-transparent">
              Train Smarter. Run Faster.
            </span>
            <br />
            <span className="text-white">Avoid Injury.</span>
          </h1>

          <p className="text-xl text-slate-300 mb-10 max-w-2xl mx-auto leading-relaxed">
            Your AI running coach analyzes your watch data and delivers personalized weekly plans to your inbox.
          </p>

          <div className="flex flex-col items-center gap-4">
            <Link href="/signup" onClick={() => trackCTAClick('hero')} className="group bg-gradient-to-r from-orange-500 via-pink-500 to-purple-600 text-white px-10 py-5 rounded-full font-bold text-lg hover:opacity-90 transition-all hover:scale-105 hover:shadow-xl hover:shadow-purple-500/25 flex items-center gap-2">
              Create My Free Plan
              <svg className="w-5 h-5 group-hover:translate-x-1 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
              </svg>
            </Link>
            <div className="flex items-center gap-3 text-sm text-slate-400 font-medium">
              <span>No credit card</span>
              <span className="text-slate-500">•</span>
              <span>Cancel anytime</span>
              <span className="text-slate-500">•</span>
              <span>2-minute setup</span>
            </div>
          </div>
        </div>

        {/* Data Flow Visualization */}
        <div className="max-w-5xl mx-auto mt-20 relative">
          <div className="grid md:grid-cols-3 gap-6 items-center">
            {/* Source Platforms */}
            <div className="space-y-4">
              <div className="bg-slate-800/80 backdrop-blur-xl border-2 border-blue-500/30 shadow-lg rounded-2xl p-6 hover:border-[#007CC3]/60 transition-colors group">
                <div className="flex items-center gap-4 mb-4">
                  <GarminLogo className="w-14 h-14" />
                  <div>
                    <div className="text-white font-bold text-lg">Garmin Connect&#8482;</div>
                    <div className="text-slate-400 text-sm">Auto-sync enabled</div>
                  </div>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    All Your Runs
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    Sleep & Recovery
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    Resting HR & VO2 Max
                  </div>
                </div>
              </div>

              <div className="bg-slate-800/80 backdrop-blur-xl border-2 border-orange-500/30 shadow-lg rounded-2xl p-6 hover:border-[#FC4C02]/60 transition-colors group">
                <div className="flex items-center gap-4 mb-4">
                  <div className="w-14 h-14 bg-[#FC4C02] rounded-xl flex items-center justify-center shadow-lg shadow-[#FC4C02]/20">
                    <StravaLogo className="w-8 h-8 text-slate-900" />
                  </div>
                  <div>
                    <div className="text-white font-bold text-lg">Strava</div>
                    <div className="text-slate-400 text-sm">Auto-sync enabled</div>
                  </div>
                </div>
                <div className="space-y-2 text-sm">
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    All Your Runs
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    Pace & Mileage
                  </div>
                  <div className="flex items-center gap-2 text-slate-300">
                    <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                    Weekly Volume
                  </div>
                </div>
              </div>
            </div>

            {/* Arrow / Flow */}
            <div className="hidden md:flex flex-col items-center justify-center">
              <div className="text-slate-400 text-sm font-medium mb-4">AUTOMATIC SYNC</div>
              <div className="relative">
                <div className="w-24 h-1 bg-gradient-to-r from-[#007CC3] via-purple-500 to-[#FC4C02] rounded-full"></div>
                <div className="absolute -right-2 -top-1.5 w-0 h-0 border-l-8 border-l-[#FC4C02] border-y-4 border-y-transparent"></div>
                <div className="absolute top-4 left-1/2 -translate-x-1/2 whitespace-nowrap">
                  <span className="text-xs text-slate-300 bg-slate-800/90 px-2 py-0.5 rounded border border-purple-500/30 font-medium">every week</span>
                </div>
              </div>
            </div>

            {/* Output - Training Plan */}
            <div className="bg-gradient-to-br from-purple-900/80 to-pink-900/80 backdrop-blur-xl border-2 border-purple-500/40 rounded-2xl p-6 shadow-2xl">
              <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 bg-gradient-to-br from-orange-400 via-pink-500 to-purple-600 rounded-xl flex items-center justify-center shadow-md">
                  <span className="text-lg">📧</span>
                </div>
                <div>
                  <div className="text-white font-bold">Your Running Plan</div>
                  <div className="text-slate-400 text-sm">Delivered weekly</div>
                </div>
              </div>

              <div className="space-y-2 mb-4 text-sm">
                <div className="bg-slate-800/70 rounded-lg p-2.5 border border-slate-700 shadow-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Mon</span>
                    <span className="text-slate-200 font-medium">Easy 5mi</span>
                  </div>
                </div>
                <div className="bg-orange-950/50 rounded-lg p-2.5 border border-orange-700/50 shadow-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Wed</span>
                    <span className="text-orange-300 font-medium">Tempo 6mi</span>
                  </div>
                </div>
                <div className="bg-purple-950/50 rounded-lg p-2.5 border border-purple-700/50 shadow-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-slate-400">Sat</span>
                    <span className="text-purple-300 font-medium">Long Run 14mi</span>
                  </div>
                </div>
                <div className="bg-green-950/50 rounded-lg p-2.5 border border-green-700/50 shadow-sm">
                  <div className="flex justify-between items-center">
                    <span className="text-green-300 font-semibold">Weekly Total</span>
                    <span className="text-green-300 font-bold">32 miles</span>
                  </div>
                </div>
              </div>

              <div className="text-xs text-slate-400 text-center">
                8 weeks to your Half Marathon 🏃‍♂️
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Auto-Sync Value Prop Banner */}
      <section className="relative z-10 py-12 border-y border-purple-500/20 bg-gradient-to-r from-slate-800/80 via-purple-900/50 to-slate-800/80 backdrop-blur-sm">
        <div className="max-w-5xl mx-auto px-6">
          <div className="flex flex-col md:flex-row items-center justify-center gap-8 md:gap-16">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-green-500/20 rounded-full flex items-center justify-center">
                <svg className="w-6 h-6 text-green-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
              </div>
              <div>
                <div className="text-white font-semibold">Auto-Sync</div>
                <div className="text-slate-400 text-sm">Data pulls automatically</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-purple-500/20 rounded-full flex items-center justify-center">
                <svg className="w-6 h-6 text-purple-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.531c0-.895-.356-1.754-.988-2.386l-.548-.547z" />
                </svg>
              </div>
              <div>
                <div className="text-white font-semibold">AI-Analyzed</div>
                <div className="text-slate-400 text-sm">Smart recommendations</div>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 bg-orange-500/20 rounded-full flex items-center justify-center">
                <svg className="w-6 h-6 text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                </svg>
              </div>
              <div>
                <div className="text-white font-semibold">Weekly Email</div>
                <div className="text-slate-400 text-sm">Right to your inbox</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works */}
      <section id="how-it-works" className="relative z-10 py-24 px-6">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">
              How It Works
            </h2>
            <p className="text-slate-400 text-lg max-w-2xl mx-auto">
              Three simple steps to personalized training
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            <div className="relative group">
              <div className="absolute -inset-1 bg-gradient-to-r from-blue-500 to-purple-500 rounded-3xl blur opacity-25 group-hover:opacity-50 transition duration-300"></div>
              <div className="relative bg-slate-800/90 border-2 border-blue-500/30 rounded-3xl shadow-xl p-8 h-full">
                <div className="w-14 h-14 bg-gradient-to-br from-blue-400 to-purple-500 rounded-2xl flex items-center justify-center mb-6">
                  <span className="text-2xl">⌚</span>
                </div>
                <h3 className="text-xl font-bold text-white mb-3">Connect Your Platform</h3>
                <p className="text-slate-400 leading-relaxed">
                  One-click connection to Garmin Connect&#8482; or Strava. We automatically pull your runs, mileage, pace, and recovery data.
                </p>
              </div>
            </div>

            <div className="relative group">
              <div className="absolute -inset-1 bg-gradient-to-r from-pink-500 to-purple-500 rounded-3xl blur opacity-25 group-hover:opacity-50 transition duration-300"></div>
              <div className="relative bg-slate-800/90 border-2 border-pink-500/30 rounded-3xl shadow-xl p-8 h-full">
                <div className="w-14 h-14 bg-gradient-to-br from-pink-400 to-purple-500 rounded-2xl flex items-center justify-center mb-6">
                  <span className="text-2xl">🎯</span>
                </div>
                <h3 className="text-xl font-bold text-white mb-3">Set Your Goal</h3>
                <p className="text-slate-400 leading-relaxed">
                  Training for a 5K? Recovering from injury? Just want to run more? Tell us your goal and we'll map out your training.
                </p>
              </div>
            </div>

            <div className="relative group">
              <div className="absolute -inset-1 bg-gradient-to-r from-purple-500 to-orange-500 rounded-3xl blur opacity-25 group-hover:opacity-50 transition duration-300"></div>
              <div className="relative bg-slate-800/90 border-2 border-purple-500/30 rounded-3xl shadow-xl p-8 h-full">
                <div className="w-14 h-14 bg-gradient-to-br from-purple-400 to-orange-500 rounded-2xl flex items-center justify-center mb-6">
                  <span className="text-2xl">📬</span>
                </div>
                <h3 className="text-xl font-bold text-white mb-3">Run with Your Plan</h3>
                <p className="text-slate-400 leading-relaxed">
                  Every week we analyze your runs and email your next week's workouts - easy days, tempos, long runs, rest days. <span className="text-white font-medium">Fully automatic.</span>
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Social Proof */}
      <section className="relative z-10 py-20 px-6 bg-gradient-to-b from-slate-800/60 to-slate-900/60 backdrop-blur-sm border-y border-purple-500/20">
        <div className="max-w-6xl mx-auto">
          {/* Stats Bar */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-16">
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-orange-400 to-pink-400 bg-clip-text text-transparent">
                100%
              </div>
              <div className="text-slate-400 text-sm mt-1">Free, No Ads</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-purple-400 to-blue-400 bg-clip-text text-transparent">
                5K–Ultra
              </div>
              <div className="text-slate-400 text-sm mt-1">All Distances</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-green-400 to-emerald-400 bg-clip-text text-transparent">
                Weekly
              </div>
              <div className="text-slate-400 text-sm mt-1">Adaptive Plans</div>
            </div>
            <div className="text-center">
              <div className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-blue-400 to-cyan-400 bg-clip-text text-transparent">
                2 min
              </div>
              <div className="text-slate-400 text-sm mt-1">Setup Time</div>
            </div>
          </div>

          {/* Testimonials */}
          <div className="text-center mb-10">
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-3">
              Runners Love Their Plans
            </h2>
            <p className="text-slate-400 text-lg">Real feedback from real runners</p>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            <div className="bg-slate-800/80 rounded-2xl border border-slate-700 p-6 shadow-sm hover:shadow-md hover:border-purple-500/40 transition-all">
              <div className="flex items-center gap-1 mb-3">
                {[...Array(5)].map((_, i) => (
                  <svg key={i} className="w-5 h-5 text-yellow-400" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                ))}
              </div>
              <p className="text-slate-300 leading-relaxed mb-4">
                &ldquo;I was winging my training for my first half marathon. RunPlan gave me structure without being overwhelming — just the right mileage for where I was.&rdquo;
              </p>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-blue-400 to-purple-500 rounded-full flex items-center justify-center text-white font-bold text-sm">
                  M
                </div>
                <div>
                  <div className="text-white font-semibold text-sm">Mike</div>
                  <div className="text-slate-500 text-xs">Half Marathon • Garmin User</div>
                </div>
              </div>
            </div>

            <div className="bg-slate-800/80 rounded-2xl border border-slate-700 p-6 shadow-sm hover:shadow-md hover:border-purple-500/40 transition-all">
              <div className="flex items-center gap-1 mb-3">
                {[...Array(5)].map((_, i) => (
                  <svg key={i} className="w-5 h-5 text-yellow-400" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                ))}
              </div>
              <p className="text-slate-300 leading-relaxed mb-4">
                &ldquo;The fact that it adjusts my plan based on my actual recovery data from Garmin is incredible. It noticed I was overtraining before I did.&rdquo;
              </p>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-orange-400 to-pink-500 rounded-full flex items-center justify-center text-white font-bold text-sm">
                  S
                </div>
                <div>
                  <div className="text-white font-semibold text-sm">Sarah</div>
                  <div className="text-slate-500 text-xs">Marathon Training • Garmin User</div>
                </div>
              </div>
            </div>

            <div className="bg-slate-800/80 rounded-2xl border border-slate-700 p-6 shadow-sm hover:shadow-md hover:border-purple-500/40 transition-all">
              <div className="flex items-center gap-1 mb-3">
                {[...Array(5)].map((_, i) => (
                  <svg key={i} className="w-5 h-5 text-yellow-400" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                  </svg>
                ))}
              </div>
              <p className="text-slate-300 leading-relaxed mb-4">
                &ldquo;Coming back from a knee injury, I needed something that would hold me back when necessary. This nailed the progression perfectly.&rdquo;
              </p>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-gradient-to-br from-green-400 to-emerald-500 rounded-full flex items-center justify-center text-white font-bold text-sm">
                  J
                </div>
                <div>
                  <div className="text-white font-semibold text-sm">James</div>
                  <div className="text-slate-500 text-xs">Injury Recovery • Strava User</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Extracted Sections */}
      <FeaturesSection />
      <SampleWeekComparison />
      <EmailPreviewSection />
      <PrivacySection />
      <FAQSection />

      {/* CTA */}
      <section className="relative z-10 py-24 px-6">
        <div className="max-w-4xl mx-auto">
          <div className="relative">
            <div className="absolute -inset-1 bg-gradient-to-r from-[#007CC3] via-purple-500 to-[#FC4C02] rounded-3xl blur-xl opacity-40"></div>
            <div className="relative bg-slate-800/90 border-2 border-purple-500/30 rounded-3xl p-12 text-center shadow-2xl">
              <div className="flex justify-center gap-4 mb-6">
                <GarminLogo className="w-14 h-14" />
                <div className="w-14 h-14 bg-[#FC4C02] rounded-xl flex items-center justify-center shadow-lg">
                  <StravaLogo className="w-8 h-8 text-white" />
                </div>
              </div>
              <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">
                Ready to Run Smarter?
              </h2>
              <p className="text-xl text-slate-300 mb-8 max-w-xl mx-auto">
                Connect your Garmin Connect&#8482; or Strava and get your first personalized running plan this week.
              </p>
              <Link href="/signup" onClick={() => trackCTAClick('bottom')} className="inline-flex items-center gap-2 bg-gradient-to-r from-orange-500 to-pink-500 text-white px-8 py-4 rounded-full font-semibold text-lg hover:from-orange-600 hover:to-pink-600 transition-all hover:scale-105 shadow-lg hover:shadow-xl">
                Create My Free Plan
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                </svg>
              </Link>
              <div className="flex items-center justify-center gap-4 mt-4 text-sm text-slate-400">
                <span>No credit card required</span>
                <span className="text-slate-600">•</span>
                <span className="flex items-center gap-1">
                  <svg className="w-4 h-4 text-green-400" fill="currentColor" viewBox="0 0 20 20">
                    <path fillRule="evenodd" d="M2.166 4.999A11.954 11.954 0 0010 1.944 11.954 11.954 0 0017.834 5c.11.65.166 1.32.166 2.001 0 5.225-3.34 9.67-8 11.317C5.34 16.67 2 12.225 2 7c0-.682.057-1.35.166-2.001zm11.541 3.708a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                  </svg>
                  Your data stays private
                </span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Mobile Sticky CTA */}
      <div
        className={`fixed bottom-0 left-0 right-0 md:hidden bg-slate-900/95 backdrop-blur-md border-t border-purple-500/20 shadow-lg z-50 p-4 transition-transform duration-300 ${
          showStickyHeader ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <Link
          href="/signup"
          onClick={() => trackCTAClick('sticky_mobile')}
          className="block w-full bg-gradient-to-r from-orange-500 to-pink-500 text-white py-3.5 rounded-full font-bold text-center hover:from-orange-600 hover:to-pink-600 transition-all shadow-md"
        >
          Start Free — Create My Plan
        </Link>
      </div>

      {/* Footer */}
      <footer className="relative z-10 py-12 px-6 border-t border-purple-500/20">
        <div className="max-w-6xl mx-auto">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4 mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-orange-400 via-pink-500 to-purple-600 flex items-center justify-center">
                <span className="text-sm">🏃‍♂️</span>
              </div>
              <span className="font-semibold text-white">RunPlan</span>
            </div>
            <div className="flex gap-6 text-sm">
              <Link href="/about" className="text-slate-400 hover:text-white transition-colors">
                About
              </Link>
              <Link href="/terms" className="text-slate-400 hover:text-white transition-colors">
                Terms
              </Link>
              <Link href="/privacy" className="text-slate-400 hover:text-white transition-colors">
                Privacy
              </Link>
              <Link href="/support" className="text-slate-400 hover:text-white transition-colors">
                Support
              </Link>
            </div>
          </div>
          <div className="text-center md:text-left mb-3">
            <p className="text-slate-500 text-sm">
              <a href="mailto:support@runplan.fun" className="text-slate-400 hover:text-white transition-colors">
                support@runplan.fun
              </a>
              {' '}<span className="text-slate-600">•</span>{' '}
              <a href="mailto:privacy@runplan.fun" className="text-slate-400 hover:text-white transition-colors">
                privacy@runplan.fun
              </a>
            </p>
          </div>
          <p className="text-slate-500 text-sm text-center md:text-left">
            © {new Date().getFullYear()} RunPlan. Run smarter, not harder.
          </p>
        </div>
      </footer>
    </div>
  )
}
