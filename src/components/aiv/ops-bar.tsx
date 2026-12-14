import Link from "next/link";
import { usd } from "@/lib/aiv/engines";

/**
 * The slim row at the very top of every tracker page (brief section 7): where you are on the left; on the right,
 * budget used and left this month in dollars, the next scheduled run, and how many engines are connected.
 */
export function OpsBar({ crumbs, spent, budget, nextRun, connected, total }: {
  crumbs: string[]; spent: number; budget: number | null; nextRun: string | null; connected: number; total: number;
}) {
  const left = budget == null ? null : Math.max(0, budget - spent);
  return (
    <div className="aiv-ops">
      <span className="bc">{crumbs.map((c, i) => <span key={c}>{i > 0 && " / "}{i === crumbs.length - 1 ? <b>{c}</b> : c}</span>)}</span>
      <span className="r">
        <span className="m">This month <b className="tnum">{usd(spent)}</b>{budget != null && <> of <b className="tnum">{usd(budget)}</b> · <b className="tnum">{usd(left)}</b> left</>}</span>
        <span className="m">Next run <b>{nextRun ?? "none scheduled"}</b></span>
        <Link href="/ai-visibility/runs" className="m" style={{ textDecoration: "none" }}>
          <span className={`aiv-dot${connected ? "" : " off"}`} /><b className="tnum">{connected}</b> of {total} engines connected
        </Link>
      </span>
    </div>
  );
}
