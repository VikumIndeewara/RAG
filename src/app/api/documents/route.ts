import { desc, eq, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { db } from "@/app/db/db";
import { documents } from "@/app/db/schemas/document-schema";
import { isExtractionMethod } from "@/lib/processor/extraction-methods";
import { reportError } from "@/lib/observability/report-error";

const MAX_DOCUMENTS = 100;
const DESCRIPTION_LENGTH = 180;

/** A short, plain-text description from the opening text of a document. */
function describe(text: string | null): string | null {
  if (!text) return null;
  const clean = text
    .replace(/^[#>*\-|\s]+/gm, " ") // markdown headings, quotes, bullets, table pipes
    .replace(/[|*_`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return null;
  if (clean.length <= DESCRIPTION_LENGTH) return clean;
  const cut = clean.slice(0, DESCRIPTION_LENGTH);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

/** The signed-in user's own uploaded documents, newest first. Shared documents are not included. */
export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to see your files." }, { status: 401 });

  try {
    const rows = await db
      .select({
        id: documents.id,
        title: documents.title,
        filename: documents.originalFilename,
        pageCount: documents.pageCount,
        extractionMethod: documents.extractionMethod,
        createdAt: documents.createdAt,
        summary: documents.summary,
        sectionCount: sql<number>`(select count(*)::int from chunks c where c.document_id = ${documents.id})`,
        openingText: sql<string | null>`(
          select left(c.text, 600) from chunks c
          where c.document_id = ${documents.id}
          order by c.start_position asc nulls last
          limit 1
        )`,
      })
      .from(documents)
      .where(eq(documents.userId, session.user.id))
      .orderBy(desc(documents.createdAt))
      .limit(MAX_DOCUMENTS);

    return Response.json(
      {
        documents: rows.map(({ openingText, extractionMethod, sectionCount, summary, ...row }) => ({
          ...row,
          sectionCount: Number(sectionCount) || 0,
          extractionMethod: isExtractionMethod(extractionMethod) ? extractionMethod : null,
          // The AI summary once the background job has written it; the opening text until then.
          description: summary ?? describe(openingText),
        })),
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    reportError(error, { area: "documents", step: "list" });
    return Response.json({ error: "Your files could not be loaded." }, { status: 500 });
  }
}
