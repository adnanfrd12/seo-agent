import { notFound } from "next/navigation";
import { Aiv, PageHead } from "@/components/aiv/ui";
import { ToastHost } from "@/components/aiv/dialog";
import { FilterBar } from "@/components/aiv/report/filters";
import { ReportBody } from "@/components/aiv/report/report-body";
import { ENGINES } from "@/lib/aiv/engines";
import { synthetic } from "./synthetic";

export const metadata = { title: "AI visibility report (synthetic preview)" };

/** Dev-only: the report's layout filled with obviously synthetic numbers, to check it against the reference. 404 in production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  const d = synthetic();
  return (
    <Aiv>
      <ToastHost>
        <div className="aiv-pc">
          <p className="aiv-note" style={{ marginBottom: 12 }}>Synthetic preview. Every number here is made up to check the layout. Real data is on /ai-visibility.</p>
          <PageHead title="AI visibility report" meta={<>Tracker <b>{d.meta.trackerName}</b> · Engines <b>{d.meta.engines} of {d.meta.enginesTotal}</b> · Prompts <b>{d.meta.prompts}</b> · Answers <b>{d.meta.answers}</b></>} filters={<FilterBar days={90} rangeLabel="Sep 15 to Dec 14, 2026" topic={null} tag={null} list={null} region={null} options={d.options} />} />
          <ReportBody d={d} engines={ENGINES.map((e) => ({ key: e.key, connected: ["chatgpt", "claude", "aio", "aim", "chatgpt_search"].includes(e.key) }))} canEdit={false} />
        </div>
      </ToastHost>
    </Aiv>
  );
}
