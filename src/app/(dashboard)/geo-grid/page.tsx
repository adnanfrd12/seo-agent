import { redirect } from "next/navigation";

// Geo-Grid Scans was folded into the GMB Rank Tracker (same thing: a Google Maps rank grid).
// Old links and bookmarks land there; past scans stay in the database untouched.
export default function GeoGridPage(): never {
  redirect("/rank-tracker");
}
