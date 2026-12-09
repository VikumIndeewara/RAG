import { headers } from "next/headers";
import { auth } from "@/lib/auth/auth";
import { getAvailableModels, getDefaultModel } from "@/lib/ai/models";

export async function GET() {
  const session = await auth.api.getSession({ headers: await headers() });
  if (!session?.user) return Response.json({ error: "Please sign in to view available models." }, { status: 401 });

  try {
    const models = await getAvailableModels();
    return Response.json({ models, defaultModel: getDefaultModel() ?? models[0]?.id ?? null });
  } catch {
    return Response.json({ error: "No AI models are available. Check the chat model configuration." }, { status: 503 });
  }
}
