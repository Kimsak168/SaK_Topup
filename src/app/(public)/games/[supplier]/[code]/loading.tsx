export default function GameTopUpLoading() {
  return (
    <main className="relative min-h-screen w-full overflow-x-clip py-3 sm:py-8">
      <div className="mx-auto max-w-7xl px-2 sm:px-6 lg:px-8">
        <div role="status" aria-label="Loading game packages" className="space-y-4 sm:space-y-5">
          <div aria-hidden="true" className="h-20 animate-pulse rounded-2xl border border-white/10 bg-slate-900" />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            <section aria-hidden="true" className="space-y-3 rounded-2xl border border-white/10 bg-slate-900 p-4">
              <div className="h-5 w-40 animate-pulse rounded bg-white/10" />
              <div className="h-12 animate-pulse rounded-xl bg-white/10" />
              <div className="h-12 animate-pulse rounded-xl bg-white/10" />
            </section>
            <section aria-hidden="true" className="space-y-3 rounded-2xl border border-white/10 bg-slate-900 p-4">
              <div className="h-5 w-44 animate-pulse rounded bg-white/10" />
              <div className="grid grid-cols-2 gap-3">
                {Array.from({ length: 4 }, (_, index) => (
                  <div key={index} className="h-24 animate-pulse rounded-xl border border-white/10 bg-white/5" />
                ))}
              </div>
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
