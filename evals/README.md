# RAG retrieval eval

`rag-cases.json` lists questions with the document that should answer them,
plus off-topic questions that should find nothing. `npm run eval:rag` runs
them through the app's real search and reports how well it does.

```powershell
# Uses DATABASE_URL (point it at the dev branch) and the PDF processor for embeddings.
$env:PDF_PROCESSOR_URL = "https://<your processor>"; $env:PDF_PROCESSOR_TOKEN = "<token>"
npm run eval:rag                              # report
npm run eval:rag -- --threshold 0.6           # try another relevance cutoff
npm run eval:rag -- --json evals/run.json     # save results
npm run eval:rag -- --min-hit5 0.8            # exit 1 if hit@5 drops below 80%
```

It is read-only and costs one embedding call per question (plus one per
document owner for off-topic questions).

## Metrics

| Metric | Meaning |
|---|---|
| hit@1 / hit@3 / hit@5 | A chunk from an expected document is in the top 1 / 3 / 5 results |
| MRR | Mean of 1 / rank of the first expected chunk (1.0 = always first) |
| found | An expected document clears the relevance cutoff at all |
| rejected | Off-topic questions return nothing above the cutoff, so the app says "no relevant material" |

## When to run it

Before and after any change that affects search: the relevance cutoff,
chunking, the embedding model, the extractor (pypdf or Docling), or the
ranking weights. Compare against `baseline.json`.

## Baseline (dev branch, December 2026)

18 questions and 3 off-topic questions, gemini-embedding-001:

| Cutoff | hit@1 | hit@3 | MRR | Off-topic rejected |
|---|---|---|---|---|
| 0.40 (old) | 94% | 100% | 0.96 | **0%** |
| **0.60 (current)** | 94% | 100% | 0.96 | **100%** |

Correct sources scored 0.69 or higher; off-topic questions peaked at 0.56.
gemini-embedding-001 rates even unrelated text around 0.5, so the old 0.40
cutoff (set for the previous model) let everything through.

## Limits

- The questions were written after reading the documents, so they share
  wording with the text and are easier than real users' questions. Add real
  questions from users over time, especially ones that went wrong.
- The cases refer to documents by title, so they only work on a database
  that has those documents (the dev branch copies production).
- Docling's text for these PDFs is missing the letter "s" ("stati tic",
  "de ign"), a font-encoding problem. Retrieval still works well, but fixing
  extraction may change the scores; re-run the eval after any fix.
