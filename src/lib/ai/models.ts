import { serverEnv } from "@/data/serverenv";

export type AvailableModel = { id: string; name: string };
export const PRIMARY_MODEL = "openai/gpt-oss-120b";
export const FALLBACK_MODEL = "gemini-3.8-flash";

export function getDefaultModel() {
  return PRIMARY_MODEL;
}

export async function getAvailableModels(): Promise<AvailableModel[]> {
  return [{ id: PRIMARY_MODEL, name: "GPT-OSS 120B (Groq, primary)" }];
}

export async function resolveModel(requestedModel?: string): Promise<string> {
  const model = requestedModel?.trim() || PRIMARY_MODEL;
  if (model !== PRIMARY_MODEL) {
    throw new Error("The selected AI model is not available.");
  }
  return model;
}

export function getAiProviderConfig(provider: "groq" | "gemini") {
  if (provider === "groq") {
    const apiKey = serverEnv.GROQ_API_KEY;
    if (!apiKey) throw new Error("GROQ_API_KEY is not configured.");
    return {
      endpoint: "https://api.groq.com/openai/v1/chat/completions",
      headers: { authorization: `Bearer ${apiKey}` },
    };
  }

  const apiKey = serverEnv.GEMINI_API_KEY ?? serverEnv.AI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");
  return {
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    headers: { authorization: `Bearer ${apiKey}` },
  };
}
