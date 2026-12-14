"use client";

import { useState } from "react";
import { Aiv, Card, Delta, EmptyState, ErrorState, ExtLink, GreenNote, NotConnected, OriginTag, PageHead, Section, Skeleton, StatRow, Tag } from "@/components/aiv/ui";
import { StatCards } from "@/components/aiv/stat-cards";
import { JumpRow } from "@/components/aiv/jump-row";
import { OpsBar } from "@/components/aiv/ops-bar";
import { DataTable } from "@/components/aiv/data-table";
import { Dialog, ToastHost, useToast } from "@/components/aiv/dialog";
import { BubbleFig, LineFig, Spark } from "@/components/aiv/charts";
import { ENGINES, KPI_COLOR, SERIES } from "@/lib/aiv/engines";

/* Placeholder values that only show how each component looks. Not data, never shipped (404 in production). */
const SECTIONS = [{ id: "g-cards", label: "Stat cards" }, { id: "g-table", label: "Table" }, { id: "g-charts", label: "Charts" }, { id: "g-states", label: "States" }, { id: "g-controls", label: "Controls" }];
const days = Array.from({ length: 30 }, (_, i) => ({ date: `Day ${i + 1}`, a: 30 + Math.sin(i / 4) * 6 + i * 0.3, b: 24 + Math.cos(i / 5) * 4, c: 18 + Math.sin(i / 3) * 3 }));
const rows = Array.from({ length: 40 }, (_, i) => ({ id: String(i), prompt: `Example prompt ${i + 1}`, vis: (i * 37) % 100, pos: 1 + ((i * 7) % 9) / 2, men: (i * 13) % 60 }));

function Inner() {
  const toast = useToast();
  const [kpi, setKpi] = useState("vis");
  const [dlg, setDlg] = useState(false);
  return (
    <Aiv>
      <OpsBar screen="Component gallery" trackers={[{ id: "g1", name: "Sample tracker", prompts: 12, costPerRun: 0.84, last: "Dec 11, 09:30", next: "Dec 18, 09:30", days: 7, status: "active", running: null }]} connected={2} total={ENGINES.length} spent={12.4} budget={50} canRun={false} />
      <div className="aiv-pc">
        <PageHead title="Component gallery" meta={<>Every shared piece of the AI Visibility screens. Values are placeholders.</>}
          filters={<><select className="aiv-dd" aria-label="Period"><option>Last 30 days</option></select><button className="aiv-btn pri" type="button">Primary</button></>} />
        <JumpRow sections={SECTIONS} engines={{ connected: { claude: true, aio: true, aim: true }, matching: "2,410 runs match" }} />

        <Section id="g-cards" title="Stat cards" desc="Coloured top edge, label with info, value with change, helper, source.">
          <StatCards selected={kpi} onSelect={setKpi} items={[
            { key: "vis", label: "Visibility score", info: "vis", value: "42.1%", delta: <Delta value={1.8} unit=" pts" />, helper: "0 to 100 score", source: "tracker runs", color: KPI_COLOR.vis },
            { key: "det", label: "Detection rate", info: "det", value: "58.0%", delta: <Delta value={-0.6} unit=" pts" />, helper: "answers naming you", source: "tracker runs", color: KPI_COLOR.det },
            { key: "top3", label: "Top 3 visibility", info: "top3", value: "31.5%", helper: "named in first three", source: "tracker runs", color: KPI_COLOR.top3 },
            { key: "pos", label: "Average position", info: "pos", value: "#2.6", delta: <Delta value={-0.2} invert />, helper: "place when named", source: "tracker runs", color: KPI_COLOR.pos },
            { key: "men", label: "Mentions", info: "men", value: "318", helper: "times named", source: "tracker runs", color: KPI_COLOR.men },
          ]} />
          <div className="aiv-mt"><StatRow items={[
            { label: "Citations", info: "cit", value: "140", color: KPI_COLOR.cit, source: "tracker runs" },
            { label: "Owned sources", info: "own", value: "22", color: KPI_COLOR.own, source: "tracker runs" },
            { label: "Share of voice", info: "sov", value: "18.4%", color: KPI_COLOR.sov, source: "tracker runs" },
          ]} /></div>
        </Section>

        <Section id="g-table" title="Table" desc="Search, sort, columns, CSV, show all, frozen first column, row detail, selection.">
          <DataTable rows={rows} rowKey={(r) => r.id} title="Prompts" info="vis" helper="Click a row for its answers." csvName="gallery"
            columns={[
              { key: "prompt", label: "Prompt", fixed: true, asc: true, value: (r) => r.prompt, cell: (r) => <><span>{r.prompt}</span><OriginTag kind={Number(r.id) % 3 === 0 ? "competitor" : Number(r.id) % 3 === 1 ? "research" : "direct"}>{Number(r.id) % 3 === 0 ? "From competitor" : Number(r.id) % 3 === 1 ? "Research" : "Typed"}</OriginTag></> },
              { key: "vis", label: "Visibility", info: "vis", num: true, value: (r) => r.vis, cell: (r) => `${r.vis}%` },
              { key: "pos", label: "Position", info: "pos", num: true, asc: true, value: (r) => r.pos, cell: (r) => `#${r.pos.toFixed(1)}` },
              { key: "men", label: "Mentions", info: "men", num: true, value: (r) => r.men },
              { key: "trend", label: "Trend", hidden: true, value: () => "", cell: (r) => <div style={{ width: 80 }}><Spark values={[3, 5, 4, 6, r.men % 7, 8]} color={KPI_COLOR.vis} /></div> },
            ]}
            defaultSort={{ key: "vis", dir: "desc" }} selectable
            selectionBar={(p, clear) => <><span>{p.length} selected</span><button className="aiv-btn sm" type="button" onClick={() => { toast(`${p.length} prompts would be added`); clear(); }}>Add to tracker</button></>}
            detail={(r) => <p className="aiv-note">Answers for {r.prompt} open here, with every engine side by side.</p>} />
        </Section>

        <Section id="g-charts" title="Charts" desc="Line chart with the brand line thicker, competition map, sparkline.">
          <div className="aiv-g2">
            <Card title="Visibility over time" info="smooth" helper="7-day average">
              <LineFig label="Visibility over time" unit="%" data={days} series={[{ key: "a", label: "You", color: "var(--series)", me: true }, { key: "b", label: "Competitor 1", color: SERIES[0] }, { key: "c", label: "Competitor 2", color: SERIES[1] }]} />
            </Card>
            <Card title="Competition map" info="cmap">
              <BubbleFig label="Competition map" points={[{ name: "You", vis: 42, pos: 2.6, mentions: 318, color: "#2563eb", me: true }, { name: "Competitor 1", vis: 55, pos: 1.9, mentions: 410, color: SERIES[0] }, { name: "Competitor 2", vis: 21, pos: 3.8, mentions: 120, color: SERIES[1] }]} />
            </Card>
          </div>
        </Section>

        <Section id="g-states" title="States" desc="Every data component has these four.">
          <GreenNote headline="The real number is higher than shown here.">A known blind spot sits first in its section.</GreenNote>
          <div className="aiv-g3">
            <Card title="Empty"><EmptyState title="No runs yet" action={<button className="aiv-btn sm" type="button">Create a tracker</button>}>The first run fills this in.</EmptyState></Card>
            <Card title="Loading"><Skeleton h={90} /></Card>
            <Card title="Error"><ErrorState>The provider did not answer. Nothing was charged.</ErrorState></Card>
            <Card title="Not connected"><NotConnected what="Cloudflare" /></Card>
          </div>
        </Section>

        <Section id="g-controls" title="Controls" desc="Buttons, inputs, tags, links, dialog, toast.">
          <Card title="Controls">
            <div className="aiv-flt">
              <button className="aiv-btn pri" type="button" onClick={() => setDlg(true)}>Open dialog</button>
              <button className="aiv-btn" type="button" onClick={() => toast("Saved")}>Show toast</button>
              <button className="aiv-btn sm" type="button">Small</button>
              <button className="aiv-btn" type="button" disabled>Disabled</button>
              <input className="aiv-in" style={{ width: 200 }} placeholder="Input" aria-label="Example input" />
              <Tag>Neutral</Tag><Tag tone="ok">Connected</Tag><Tag tone="warn">Needs app capture</Tag><Tag tone="bad">Error</Tag><Tag tone="you">You</Tag>
              <ExtLink href="https://example.com/page" />
            </div>
          </Card>
        </Section>
        <Dialog open={dlg} onClose={() => setDlg(false)} title="Add to a tracker"
          actions={<><button className="aiv-btn" type="button" onClick={() => setDlg(false)}>Cancel</button><button className="aiv-btn pri" type="button" onClick={() => { setDlg(false); toast("Added"); }}>Add</button></>}>
          <p className="mute">Pick a tracker. The cost is shown before anything runs.</p>
        </Dialog>
      </div>
    </Aiv>
  );
}

export function Gallery() {
  return <ToastHost><Inner /></ToastHost>;
}
