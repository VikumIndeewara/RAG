import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { db } from "@/app/db/db";
import { userOnboarding } from "@/app/db/schemas/onboarding-schema";
import { reportError } from "@/lib/observability/report-error";

async function getUserId() {
  const session = await auth.api.getSession({ headers: await headers() });
  return session?.user?.id ?? null;
}

const signInRequired = () => Response.json({ error: "Please sign in." }, { status: 401 });

async function setTourCompletedAt(userId: string, tourCompletedAt: Date | null) {
  const updatedAt = new Date();
  await db.insert(userOnboarding).values({ userId, tourCompletedAt, updatedAt })
    .onConflictDoUpdate({ target: userOnboarding.userId, set: { tourCompletedAt, updatedAt } });
}

/** Whether the signed-in user has finished (or skipped) the guided tour. */
export async function GET() {
  const userId = await getUserId();
  if (!userId) return signInRequired();
  try {
    const [row] = await db.select({ tourCompletedAt: userOnboarding.tourCompletedAt })
      .from(userOnboarding).where(eq(userOnboarding.userId, userId)).limit(1);
    return Response.json({ completed: Boolean(row?.tourCompletedAt) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    // Fail closed: never interrupt the user with a tour we can't record.
    reportError(error, { area: "onboarding", step: "read-tour" });
    return Response.json({ completed: true }, { headers: { "Cache-Control": "private, no-store" } });
  }
}

/** Marks the tour as finished, so it isn't shown again. */
export async function POST() {
  const userId = await getUserId();
  if (!userId) return signInRequired();
  try {
    await setTourCompletedAt(userId, new Date());
    return Response.json({ completed: true });
  } catch (error) {
    reportError(error, { area: "onboarding", step: "complete-tour" });
    return Response.json({ error: "Couldn't save your tour progress." }, { status: 500 });
  }
}

/** Resets the tour so it plays again on the next visit to the chat page. */
export async function DELETE() {
  const userId = await getUserId();
  if (!userId) return signInRequired();
  try {
    await setTourCompletedAt(userId, null);
    return Response.json({ completed: false });
  } catch (error) {
    reportError(error, { area: "onboarding", step: "reset-tour" });
    return Response.json({ error: "Couldn't reset the tour." }, { status: 500 });
  }
}
