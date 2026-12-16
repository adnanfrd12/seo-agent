import Link from "next/link";
import type { ReactNode } from "react";
import { clockState } from "@/lib/runs/clock";
import { ToastHost } from "../dialog";
import { OpsBar } from "../ops-bar";
import { Aiv } from "../ui";
import type { AivContext } from "@/lib/aiv/context";
import type { TrackerRow } from "@/lib/aiv/trackers";

/** Every AI Visibility page: the design scope, toasts and the operations bar above the content. */
export async function AivShell({ ctx, screen, trackers, current, picker, children }: { ctx: AivContext; screen: string; trackers: TrackerRow[]; current?: string | null; picker?: boolean; children: ReactNode }) {
  const usable = ctx.engines.filter((e) => e.connected && !e.off).length;
  const { stopped } = await clockState(ctx.admin);
  return (
    <Aiv>
      <ToastHost>
        <OpsBar screen={screen} trackers={trackers} current={current} picker={picker} connected={usable} total={ctx.engines.length}
          spent={ctx.budget.spent} budget={ctx.budget.budget} canRun={ctx.canEdit} />
        {stopped && <div role="alert" className="aiv-card" style={{ margin: "12px 0", borderLeft: "4px solid #dc2626" }}><b>Background work has stopped. Runs are not moving.</b> The software is starting it again now. <Link href="/ai-visibility/runs">See connections and run history</Link></div>}
        <div className="aiv-pc">{children}</div>
      </ToastHost>
    </Aiv>
  );
}
