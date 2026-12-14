import { notFound } from "next/navigation";
import { Gallery } from "./gallery";

export const metadata = { title: "AI Visibility components" };

/** Dev-only gallery of the AI Visibility design layer (brief stage A1). Not reachable in production. */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Gallery />;
}
