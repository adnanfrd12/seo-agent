import { NotYet } from "@/components/competitors/ui";
import { ColChart } from "@/components/ga4x/charts";
import { C, fmt } from "@/components/ga4x/fmt";
import { Table } from "@/components/ga4x/table";
import { Band, Card, Grid, Kpi, Kpis } from "@/components/ga4x/ui";
import { ENGINES } from "@/lib/ai/visibility";
import { CmScreen } from "../_cm/screen";

export const maxDuration = 300;

export default function AiAnswersPage() {
  return (
    <CmScreen title="AI answers" description="Who Google's AI Overviews cite on your keywords, and how often AI assistants name each business." screen={null}>
      {(m) => {
        const S = m.sites, me = S[0];
        const total = m.ai.mentions.flat().reduce((a, b) => a + b, 0);
        return (
          <>
            <Kpis>
              <Kpi label="Keywords with an AI Overview" tech="SERP API · ai_overview" value={fmt("int", m.ai.kws.length)} note={`of ${m.tk.length} tracked`} />
              <Kpi label="You're cited in" value={fmt("int", me.aiCite)} note={`leader: ${Math.max(...S.slice(1).map((s) => s.aiCite))}`} />
              <Kpi label="AI assistant mentions" tech="AI Visibility checks" value={fmt("int", total)} note={`${m.ai.prompts} answers checked`} />
            </Kpis>
            <Band title="Charts" />
            <Grid>
              <Card title="Cited in Google AI Overviews" tech="SERP API · ai_overview references" sub="Tracked keywords where Google's AI Overview links to each site" span={6}>
                <ColChart id="cm-aio" labels={S.map((s) => s.short)} f="int" series={[{ name: "Keywords cited", values: S.map((s) => s.aiCite), color: C[3] }]} />
              </Card>
              <Card title="Mentions in AI assistants" source="dfs+claude" kind="calc" tech="AI Visibility prompts (ChatGPT, Perplexity, Gemini, AI Mode, Claude)" sub="Times each business is named in the latest answers to your AI Visibility prompts" span={6}>
                {m.ai.engines.length ? <ColChart id="cm-llm" labels={S.map((s) => s.short)} f="int" stacked series={m.ai.engines.map((e, ri) => ({ name: ENGINES[e].label, values: m.ai.mentions[ri], color: C[ri % C.length] }))} />
                  : <NotYet what="No AI assistant checks yet" why="Add prompts on the AI Visibility screen; the latest answers are counted here." />}
              </Card>
            </Grid>
            <Band title="Tables and lists" />
            <Grid>
              <Card title="AI Overview keywords" tech="SERP API · ai_overview" sub="Tracked keywords where Google shows an AI Overview, and who it cites">
                <Table cols={[{ k: "kw", label: "Keyword", wrap: true }, { k: "vol", label: "Volume", num: true }, { k: "cited", label: "Sites cited", wrap: true }, { k: "you", label: "You cited", kind: "yn" }]} rows={m.ai.kws} facets={[{ k: "you", label: "You cited" }]} empty="No AI Overviews on your tracked keywords in the latest check." />
              </Card>
            </Grid>
          </>
        );
      }}
    </CmScreen>
  );
}
