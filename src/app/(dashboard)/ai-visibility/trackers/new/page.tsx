import type { Metadata } from "next";
import { TrackerFormPage } from "@/components/aiv/trackers/form-page";

export const metadata: Metadata = { title: "New tracker · AI Visibility" };
export const maxDuration = 300; // "Run right after saving" drains its first answers in the background of the request

export default function NewTrackerPage() {
  return <TrackerFormPage id={null} />;
}
