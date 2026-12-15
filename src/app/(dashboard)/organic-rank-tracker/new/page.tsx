import type { Metadata } from "next";
import { FormPage } from "@/components/ort/form-page";

export const metadata: Metadata = { title: "New tracker · Organic Rank Tracker" };
export const maxDuration = 300;
export default async function Page({ searchParams }: { searchParams: Promise<{ kw?: string }> }) {
  const { kw } = await searchParams;
  return <FormPage id={null} prefill={kw?.slice(0, 20000)} />;
}
