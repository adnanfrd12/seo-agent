import type { Metadata } from "next";
import { FormPage } from "@/components/ort/form-page";

export const metadata: Metadata = { title: "Edit tracker · Organic Rank Tracker" };
export const maxDuration = 300;
export default async function Page({ params }: { params: Promise<{ id: string }> }) { return <FormPage id={(await params).id} />; }
