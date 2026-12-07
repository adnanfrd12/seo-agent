import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertSameOrigin, errorResponse, HttpError, parseProvider, requireAdmin } from "@/lib/integrations/http";
import { connectWithOrgAccount } from "@/lib/integrations/shared-accounts";

export const maxDuration = 60;

type Ctx = { params: Promise<{ provider: string }> };
const body = z.object({ sourceConnectionId: z.uuid() });

/** Connects the active client with a Google login another client of the same organization already holds. */
export async function POST(request: NextRequest, { params }: Ctx) {
  try {
    assertSameOrigin(request);
    const provider = parseProvider((await params).provider);
    const { client } = await requireAdmin();
    const parsed = body.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError(400, "Choose a Google account.");
    return NextResponse.json(await connectWithOrgAccount(client.id, provider, parsed.data.sourceConnectionId));
  } catch (e) {
    return errorResponse(e);
  }
}
