import "server-only";
import type { Handler } from "@/lib/aiv/queue";
import { noop, serpCollect, serpPoll, serpPost } from "./runs";

/** The ORT job kinds, merged into the shared worker's table (src/lib/aiv/jobs.ts). Later stages add their kinds here. */
export const ORT_HANDLERS: Record<string, Handler> = {
  ort_noop: async () => noop(),
  ort_serp_post: serpPost,
  ort_serp_poll: serpPoll,
  ort_serp_collect: serpCollect,
};
