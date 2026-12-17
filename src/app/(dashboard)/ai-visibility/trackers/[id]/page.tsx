import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TrackerFormPage } from "@/components/aiv/trackers/form-page";

export const metadata: Metadata = { title: "Edit tracker · AI Visibility" };
export const maxDuration = 120; // saving and Run now queue work; the answers run on the worker route

export default async function EditTrackerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  return <TrackerFormPage id={id} />;
}
