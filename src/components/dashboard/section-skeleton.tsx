/**
 * Placeholder for a section that streams in after the top of the page (wrap the slow section in <Suspense> with
 * this as the fallback): the page shows at once and the section swaps in without a jump.
 */
export function SectionSkeleton({ label = "Loading", blocks = 1, height = "h-56", className = "mt-6" }: {
  label?: string; blocks?: number; height?: string; className?: string;
}) {
  return (
    <div aria-busy="true" aria-label={label} className={`${className} grid gap-4 ${blocks > 1 ? "lg:grid-cols-2" : ""}`}>
      {Array.from({ length: blocks }, (_, i) => <div key={i} className={`skeleton rounded-[10px] ${height}`} />)}
      <span className="sr-only">{label}…</span>
    </div>
  );
}
