/**
 * Walks a Google Drive folder tree breadth-first, saving PDFs as it finds them.
 *
 * Pure logic with no Drive or database code: the caller supplies `listFolderPage` and
 * `savePdfs`. The workflow passes its durable steps, so each folder page is its own retryable
 * step. Kept free of imports so it can be unit-tested with a fake Drive.
 */

export type WalkPdf = { id: string; name: string; mimeType: string };
export type WalkFolder = { id: string; name: string };
export type FolderPage = { pdfs: WalkPdf[]; folders: WalkFolder[]; nextPageToken?: string };
export type FoundPdf = WalkPdf & { folderPath: string };

export type WalkLimits = {
  /** Subfolder levels below the imported folder to include (the imported folder is level 0). */
  maxDepth: number;
  /** Stop once this many PDFs have been saved. */
  maxFiles: number;
};

export type WalkResult = {
  pdfsSaved: number;
  foldersScanned: number;
  /** Subfolders not entered because they're deeper than maxDepth. */
  foldersTooDeep: number;
  /** True when the scan stopped early because maxFiles was reached. */
  stoppedAtFileLimit: boolean;
};

export async function walkDriveFolder({
  rootFolderId,
  listFolderPage,
  savePdfs,
  limits,
}: {
  rootFolderId: string;
  listFolderPage: (folderId: string, pageToken?: string) => Promise<FolderPage>;
  /**
   * Saves PDFs and returns the total number of PDFs now stored for the import. Returning the
   * stored total (not this call's inserts) keeps the count right when a save step is retried.
   */
  savePdfs: (pdfs: FoundPdf[]) => Promise<number>;
  limits: WalkLimits;
}): Promise<WalkResult> {
  const queue: { id: string; path: string; depth: number }[] = [{ id: rootFolderId, path: "", depth: 0 }];
  // A folder reached twice (Drive allows multiple parents) is visited once, so loops end.
  const visited = new Set<string>([rootFolderId]);
  // A PDF listed in two folders is offered for saving once.
  const seenPdfs = new Set<string>();
  const result: WalkResult = { pdfsSaved: 0, foldersScanned: 0, foldersTooDeep: 0, stoppedAtFileLimit: false };

  while (queue.length) {
    const folder = queue.shift()!;
    result.foldersScanned += 1;
    let pageToken: string | undefined;

    do {
      const page = await listFolderPage(folder.id, pageToken);

      // Only PDFs not seen earlier in this walk count against the limit.
      const unseen = page.pdfs.filter((pdf) => !seenPdfs.has(pdf.id));
      const room = Math.max(0, limits.maxFiles - result.pdfsSaved);
      const batch = unseen.slice(0, room).map((pdf) => ({ ...pdf, folderPath: folder.path }));
      if (batch.length) {
        for (const pdf of batch) seenPdfs.add(pdf.id);
        result.pdfsSaved = await savePdfs(batch);
      }
      if (unseen.length > batch.length) {
        result.stoppedAtFileLimit = true;
        return result;
      }

      for (const subfolder of page.folders) {
        if (visited.has(subfolder.id)) continue;
        visited.add(subfolder.id);
        if (folder.depth + 1 > limits.maxDepth) {
          result.foldersTooDeep += 1;
          continue;
        }
        queue.push({
          id: subfolder.id,
          path: folder.path ? `${folder.path}/${subfolder.name}` : subfolder.name,
          depth: folder.depth + 1,
        });
      }

      pageToken = page.nextPageToken;
    } while (pageToken);
  }

  return result;
}

/** A short note for the admin dashboard when a limit was hit, or null. */
export function describeWalkLimits(result: WalkResult, limits: WalkLimits): string | null {
  const notes: string[] = [];
  if (result.stoppedAtFileLimit) notes.push(`Stopped at the ${limits.maxFiles}-PDF limit; some PDFs weren't imported.`);
  if (result.foldersTooDeep) {
    notes.push(`Skipped ${result.foldersTooDeep} ${result.foldersTooDeep === 1 ? "folder" : "folders"} deeper than ${limits.maxDepth} levels.`);
  }
  return notes.length ? notes.join(" ") : null;
}
