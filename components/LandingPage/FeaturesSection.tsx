import { GarminLogo, StravaLogo } from './PlatformLogos'

export default function FeaturesSection() {
  return (
    <section className="relative z-10 py-24 px-6">
      <div className="max-w-6xl mx-auto">
        <div className="text-center mb-16">
          <h2 className="text-4xl md:text-5xl font-bold text-white mb-4">
            Why Runners Love It
          </h2>
          <p className="text-slate-400 text-lg max-w-2xl mx-auto">
            Running plans that adapt to how your body actually feels
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-gradient-to-br from-blue-950/60 to-blue-900/40 border-2 border-blue-500/30 rounded-3xl p-8 hover:border-blue-400/50 hover:shadow-lg hover:shadow-blue-500/10 transition-all group">
            <div className="flex items-center gap-3 mb-5">
              <GarminLogo className="w-10 h-10" />
              <div className="w-10 h-10 bg-slate-800 rounded-lg flex items-center justify-center shadow-sm">
                <StravaLogo className="w-5 h-5 text-[#FC4C02]" />
              </div>
            </div>
            <h3 className="text-xl font-bold text-white mb-3">No Logging Required</h3>
            <p className="text-slate-400 leading-relaxed">
              Your runs sync <span className="text-white font-semibold">automatically</span>. No entering miles, paces, or rest days. We pull everything from your watch.
            </p>
          </div>

          <div className="bg-gradient-to-br from-green-950/60 to-emerald-900/40 border-2 border-green-500/30 rounded-3xl p-8 hover:border-green-400/50 hover:shadow-lg hover:shadow-green-500/10 transition-all">
            <div className="w-12 h-12 bg-green-500/20 rounded-xl flex items-center justify-center mb-5">
              <span className="text-2xl">💚</span>
            </div>
            <h3 className="text-xl font-bold text-white mb-3">Recovery-Aware Mileage</h3>
            <p className="text-slate-400 leading-relaxed">
              Bad sleep? Elevated heart rate? We'll dial back your miles. Feeling fresh? Let's push that long run. Your plan adapts weekly.
            </p>
          </div>

          <div className="bg-gradient-to-br from-purple-950/60 to-purple-900/40 border-2 border-purple-500/30 rounded-3xl p-8 hover:border-purple-400/50 hover:shadow-lg hover:shadow-purple-500/10 transition-all">
            <div className="w-12 h-12 bg-purple-500/20 rounded-xl flex items-center justify-center mb-5">
              <span className="text-2xl">🏁</span>
            </div>
            <h3 className="text-xl font-bold text-white mb-3">Plans That Fit Your Goals</h3>
            <p className="text-slate-400 leading-relaxed">
              Race training, base building, injury recovery, or just getting faster - get the right mix of runs tailored to where you are and where you want to be.
            </p>
          </div>

          <div className="bg-gradient-to-br from-orange-950/60 to-orange-900/40 border-2 border-orange-500/30 rounded-3xl p-8 hover:border-orange-400/50 hover:shadow-lg hover:shadow-orange-500/10 transition-all">
            <div className="w-12 h-12 bg-orange-500/20 rounded-xl flex items-center justify-center mb-5">
              <span className="text-2xl">📬</span>
            </div>
            <h3 className="text-xl font-bold text-white mb-3">Just Check Your Email</h3>
            <p className="text-slate-400 leading-relaxed">
              Your weekly plan arrives with every run mapped out - distance, pace, and purpose. No app. Just lace up and go.
            </p>
          </div>
        </div>
      </div>
    </section>
  )
}
