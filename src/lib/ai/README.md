# Grounded chat answers

`answerFromRetrievedChunks` receives only passages returned by the retrieval
engine. It sends a system instruction that requires evidence from those lecture
notes, clear explanations, and `[S1]` style citations. It removes unknown citation
IDs and adds source markers if the model omits them. If retrieval returns no
passages above its semantic threshold, the chat API skips generation and reports
that no relevant material was found.

Generation uses Groq GPT-OSS 120B first and retries the same grounded request
with Gemini 3.8 Flash if Groq fails or returns no answer. Configure
`GROQ_API_KEY` and `GEMINI_API_KEY` in the server environment. For backward
compatibility with the existing Google configuration, `AI_API_KEY` is used for
Gemini when `GEMINI_API_KEY` is unset. The chat UI exposes the primary model;
the fallback is automatic, and credentials remain server-side.
