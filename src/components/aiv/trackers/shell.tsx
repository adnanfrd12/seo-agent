import type { ReactNode } from "react";
import { ToastHost } from "../dialog";
import { OpsBar } from "../ops-bar";
import { Aiv } from "../ui";
import type { AivContext } from "@/lib/aiv/context";
import type { TrackerRow } from "@/lib/aiv/trackers";

/** Every AI Visibility page: the design scope, toasts and the operations bar above the content. */
export function AivShell({ ctx, screen, trackers, current, picker, children }: { ctx: AivContext; screen: string; trackers: TrackerRow[]; current?: string | null; picker?: boolean; children: ReactNode }) {
  const usable = ctx.engines.filter((e) => e.connected && !e.off).length;
  return (
    <Aiv>
      <ToastHost>
        <OpsBar screen={screen} trackers={trackers} current={current} picker={picker} connected={usable} total={ctx.engines.length}
          spent={ctx.budget.spent} budget={ctx.budget.budget} canRun={ctx.canEdit} />
        <div className="aiv-pc">{children}</div>
      </ToastHost>
    </Aiv>
  );
}
