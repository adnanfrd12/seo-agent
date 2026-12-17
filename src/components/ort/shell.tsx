import type { ReactNode } from "react";
import Link from "next/link";
import { ToastHost } from "@/components/aiv/dialog";
import { Aiv } from "@/components/aiv/ui";
import { usd } from "@/lib/aiv/engines";
import { clockState } from "@/lib/runs/clock";
import type { OrtContext } from "@/lib/ort/data";
import { RunProgress } from "./run-progress";

const TABS = [["/organic-rank-tracker", "Trackers"], ["/organic-rank-tracker/research", "Keyword research"], ["/organic-rank-tracker/runs", "Runs and connections"]] as const;

/** Every Organic Rank Tracker page: the design scope, toasts, and the slim operations bar (where you are, money, live run progress). */
export async function OrtShell({ ctx, screen, tracker, children }: { ctx: OrtContext; screen: string; tracker?: { id: string; name: string } | null; children: ReactNode }) {
  // the clock check every tracker screen makes: an old tick is restarted by this page view, a very old one is shown in red
  const { stopped } = await clockState(ctx.admin);
  return (
    <Aiv>
      <ToastHost>
        <div className="aiv-ops">
          <nav aria-label="Organic Rank Tracker" style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <b>Organic Rank Tracker</b>
            {TABS.map(([href, label]) => <Link key={href} className={`aiv-chip${screen === label ? " on" : ""}`} href={href} aria-current={screen === label ? "page" : undefined}>{label}</Link>)}
            {tracker && <span className="mute">› {tracker.name}</span>}
          </nav>
          <span className="sp" style={{ marginLeft: "auto", display: "flex", gap: 14, alignItems: "center", fontSize: 12.5 }}>
            {tracker && <RunProgress trackerId={tracker.id} canEdit={ctx.canEdit} />}
            <span title="Dollars spent this month across AI Visibility and Organic Rank Tracker">Spent this month <b className="tnum">{usd(ctx.budget.spent)}</b>{ctx.budget.budget != null && <> of <b className="tnum">{usd(ctx.budget.budget)}</b></>}</span>
          </span>
        </div>
        {stopped && <div role="alert" className="aiv-card" style={{ margin: "12px 0", borderLeft: "4px solid #dc2626" }}><b>Background work has stopped. Runs are not moving.</b> The software is starting it again now. <Link href="/organic-rank-tracker/runs">See connections and run history</Link></div>}
        <div className="aiv-pc">{children}</div>
      </ToastHost>
    </Aiv>
  );
}
