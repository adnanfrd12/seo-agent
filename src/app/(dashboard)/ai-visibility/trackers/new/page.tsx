import type { Metadata } from "next";
import { TrackerFormPage } from "@/components/aiv/trackers/form-page";

export const metadata: Metadata = { title: "New tracker · AI Visibility" };
export const maxDuration = 120; // saving writes up to 2,000 prompts and queues a run; the answers run on the worker route

export default function NewTrackerPage() {
  return <TrackerFormPage id={null} />;
}
