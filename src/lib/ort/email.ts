import "server-only";
import { createHmac } from "node:crypto";
import { emailConfigured } from "@/lib/notify";
import { serverEnv } from "@/lib/env";
import { changeOf } from "./format";
import type { KwRow } from "./data";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] as string);
export const unsubSig = (trackerId: string, email: string) => createHmac("sha256", serverEnv().CRON_SECRET).update(`ort-unsub:${trackerId}:${email.toLowerCase()}`).digest("hex").slice(0, 32);

/** One email per recipient, each with its own unsubscribe link (brief 11). Best effort: a failing mail never fails a job. */
export async function sendEmail(to: string[], subject: string, html: string, unsubBase: string): Promise<void> {
  if (!emailConfigured()) return;
  const trackerId = new URL(unsubBase).searchParams.get("t") ?? "";
  for (const email of to) {
    const link = `${unsubBase}&e=${encodeURIComponent(email)}&s=${unsubSig(trackerId, email)}`;
    try {
      await fetch("https://api.resend.com/emails", {
        method: "POST", signal: AbortSignal.timeout(10_000),
        headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`, "content-type": "application/json" },
        body: JSON.stringify({ from: process.env.ALERT_EMAIL_FROM!.trim(), to: [email], subject, html: `${html}<p style="font-size:12px;color:#777"><a href="${link}">Stop these emails for this tracker</a></p>`, headers: { "List-Unsubscribe": `<${link}>` } }),
      });
    } catch { /* best effort */ }
  }
}

const wrap = (title: string, body: string) => `<div style="font-family:system-ui,sans-serif;max-width:600px;color:#1d1f24"><h2 style="margin:0 0 4px">${esc(title)}</h2>${body}</div>`;
const pos = (n: number | null | undefined, depth: number) => (n == null ? `not in top ${depth}` : String(Math.round(n)));
const kwList = (rows: KwRow[], depth: number) => `<ul style="padding-left:18px">${rows.map((r) => `<li><b>${esc(r.keyword)}</b>: ${esc(pos(r.series[0]?.old, r.series[0]?.depth ?? depth))} to ${esc(pos(r.series[0]?.pos, r.series[0]?.depth ?? depth))}</li>`).join("")}</ul>`;

export function weeklyHtml(o: { tracker: { name: string; domain: string; depth?: number | null }; rows: KwRow[]; recs: { keyword: string; kind: string; gain: number | null }[]; link: string; unsubBase: string }) {
  const d = Number(o.tracker.depth ?? 20);
  const live = o.rows.filter((r) => !r.paused);
  const p = (r: KwRow) => r.series[0]?.pos ?? r.gscPos ?? r.bingPos ?? null;
  const old = (r: KwRow) => r.series[0]?.old ?? r.gscOld ?? r.bingOld ?? null;
  const ch = (r: KwRow) => changeOf(p(r), old(r), r.series[0]?.pos == null && r.gscPos != null);
  const up = live.filter((r) => ch(r).kind === "up").sort((a, b) => ch(b).by - ch(a).by);
  const down = live.filter((r) => ch(r).kind === "down").sort((a, b) => ch(b).by - ch(a).by);
  const card = (l: string, v: number) => `<td style="padding:8px 12px;border:1px solid #e5e7eb;text-align:center"><div style="font-size:20px;font-weight:600">${v}</div><div style="font-size:12px;color:#666">${l}</div></td>`;
  const body = `<p style="color:#666;margin:0 0 12px">${esc(o.tracker.domain)}</p><table style="border-collapse:collapse"><tr>${card("Keywords", live.length)}${card("Going up", up.length)}${card("Going down", down.length)}${card("In top 3", live.filter((r) => (p(r) ?? 99) <= 3).length)}${card("In top 10", live.filter((r) => (p(r) ?? 99) <= 10).length)}</tr></table>`
    + (up.length ? `<h3>Biggest moves up</h3>${kwList(up.slice(0, 5), d)}` : "")
    + (down.length ? `<h3>Biggest moves down</h3>${kwList(down.slice(0, 5), d)}` : "")
    + (o.recs.length ? `<h3>What to do next</h3><ul style="padding-left:18px">${o.recs.map((r) => `<li><b>${esc(r.keyword)}</b>${r.gain ? `: possible gain about ${r.gain} clicks a month` : ""}</li>`).join("")}</ul>` : "")
    + `<p><a href="${o.link}">Open the report</a></p>`;
  return { subject: `${o.tracker.name}: your weekly ranking summary`, html: wrap("Organic Rank Tracker", body) };
}

export function top10Html(o: { tracker: { name: string; domain: string; depth?: number | null }; entered: KwRow[]; left: KwRow[]; link: string; unsubBase: string }) {
  const d = Number(o.tracker.depth ?? 20);
  const body = (o.entered.length ? `<h3>Entered the top 10</h3>${kwList(o.entered, d)}` : "") + (o.left.length ? `<h3>Left the top 10</h3>${kwList(o.left, d)}` : "") + `<p><a href="${o.link}">Open the report</a></p>`;
  return { subject: `${o.tracker.name}: top 10 changes`, html: wrap("Organic Rank Tracker", body) };
}
