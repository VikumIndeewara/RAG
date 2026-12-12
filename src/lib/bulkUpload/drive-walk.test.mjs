import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { describeWalkLimits, walkDriveFolder } from "./drive-walk.ts";

const pdf = (id) => ({ id, name: `${id}.pdf`, mimeType: "application/pdf" });

/** A fake Drive: { folderId: [page, page, ...] }, each page { pdfs, folders }. */
function fakeDrive(tree) {
  const calls = [];
  const listFolderPage = async (folderId, pageToken) => {
    calls.push(`${folderId}:${pageToken ?? 0}`);
    const pages = tree[folderId] ?? [{ pdfs: [], folders: [] }];
    const index = pageToken ? Number(pageToken) : 0;
    return { ...pages[index], nextPageToken: index + 1 < pages.length ? String(index + 1) : undefined };
  };
  return { listFolderPage, calls };
}

/** A fake store like the database: duplicates are ignored, and it returns the stored total. */
function collector({ failAfterInsertOnCall } = {}) {
  const saved = [];
  const seen = new Set();
  let calls = 0;
  const store = async (pdfs) => {
    for (const file of pdfs) {
      if (seen.has(file.id)) continue;
      seen.add(file.id);
      saved.push(file);
    }
    return saved.length;
  };
  // Like a durable step: if an attempt fails after the insert committed, it's run again.
  const savePdfs = async (pdfs) => {
    calls += 1;
    if (calls === failAfterInsertOnCall) {
      await store(pdfs);
      return store(pdfs); // retry: rows already stored are skipped, total is unchanged
    }
    return store(pdfs);
  };
  return { saved, savePdfs };
}

const limits = { maxDepth: 5, maxFiles: 500 };

describe("walkDriveFolder", () => {
  it("finds PDFs in nested folders and records their folder path", async () => {
    const { listFolderPage } = fakeDrive({
      root: [{ pdfs: [pdf("top")], folders: [{ id: "f1000", name: "1000L" }, { id: "f2000", name: "2000L" }] }],
      f1000: [{ pdfs: [], folders: [{ id: "sem1", name: "1stSEM" }] }],
      sem1: [{ pdfs: [pdf("deep")], folders: [] }],
      f2000: [{ pdfs: [pdf("other")], folders: [] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits });

    assert.deepEqual(saved.map((file) => [file.id, file.folderPath]), [
      ["top", ""], ["other", "2000L"], ["deep", "1000L/1stSEM"],
    ]);
    assert.deepEqual(result, { pdfsSaved: 3, foldersScanned: 4, foldersTooDeep: 0, stoppedAtFileLimit: false });
  });

  it("follows every page of a large folder", async () => {
    const { listFolderPage, calls } = fakeDrive({
      root: [{ pdfs: [pdf("a")], folders: [] }, { pdfs: [pdf("b")], folders: [{ id: "sub", name: "Sub" }] }],
      sub: [{ pdfs: [pdf("c")], folders: [] }],
    });
    const { saved, savePdfs } = collector();
    await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits });
    assert.deepEqual(saved.map((file) => file.id), ["a", "b", "c"]);
    assert.deepEqual(calls, ["root:0", "root:1", "sub:0"]);
  });

  it("stops entering folders below the depth limit and counts them", async () => {
    // root(0) > L1 > L2 > L3: with maxDepth 2, L3 is skipped.
    const { listFolderPage } = fakeDrive({
      root: [{ pdfs: [], folders: [{ id: "L1", name: "L1" }] }],
      L1: [{ pdfs: [pdf("one")], folders: [{ id: "L2", name: "L2" }] }],
      L2: [{ pdfs: [pdf("two")], folders: [{ id: "L3", name: "L3" }] }],
      L3: [{ pdfs: [pdf("three")], folders: [] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits: { maxDepth: 2, maxFiles: 500 } });
    assert.deepEqual(saved.map((file) => file.id), ["one", "two"]);
    assert.equal(result.foldersTooDeep, 1);
    assert.equal(describeWalkLimits(result, { maxDepth: 2, maxFiles: 500 }), "Skipped 1 folder deeper than 2 levels.");
  });

  it("stops at the file limit without saving more", async () => {
    const { listFolderPage, calls } = fakeDrive({
      root: [{ pdfs: [pdf("a"), pdf("b")], folders: [{ id: "sub", name: "Sub" }] }],
      sub: [{ pdfs: [pdf("c"), pdf("d")], folders: [{ id: "never", name: "Never" }] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits: { maxDepth: 5, maxFiles: 3 } });
    assert.deepEqual(saved.map((file) => file.id), ["a", "b", "c"]);
    assert.equal(result.stoppedAtFileLimit, true);
    assert.ok(!calls.includes("never:0"), "kept scanning after the limit");
    assert.match(describeWalkLimits(result, { maxDepth: 5, maxFiles: 3 }), /3-PDF limit/);
  });

  it("visits a folder reached twice only once, so loops end", async () => {
    const { listFolderPage, calls } = fakeDrive({
      root: [{ pdfs: [], folders: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
      a: [{ pdfs: [pdf("x")], folders: [{ id: "b", name: "B" }, { id: "root", name: "Root" }] }],
      b: [{ pdfs: [pdf("y")], folders: [{ id: "a", name: "A" }] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits });
    assert.deepEqual(saved.map((file) => file.id).sort(), ["x", "y"]);
    assert.equal(result.foldersScanned, 3);
    assert.deepEqual(calls, ["root:0", "a:0", "b:0"]);
  });

  it("counts a PDF that appears in two folders once", async () => {
    const { listFolderPage } = fakeDrive({
      root: [{ pdfs: [pdf("shared")], folders: [{ id: "sub", name: "Sub" }] }],
      sub: [{ pdfs: [pdf("shared")], folders: [] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits });
    assert.equal(saved.length, 1);
    assert.equal(result.pdfsSaved, 1);
  });

  it("doesn't let a duplicate PDF use up the last free slot", async () => {
    // 2 saved, limit 3; the next page holds a duplicate and one new PDF, which still fits.
    const { listFolderPage } = fakeDrive({
      root: [{ pdfs: [pdf("a"), pdf("b")], folders: [{ id: "sub", name: "Sub" }] }],
      sub: [{ pdfs: [pdf("a"), pdf("c")], folders: [] }],
    });
    const { saved, savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits: { maxDepth: 5, maxFiles: 3 } });
    assert.deepEqual(saved.map((file) => file.id), ["a", "b", "c"]);
    assert.equal(result.stoppedAtFileLimit, false);
  });

  it("keeps the file limit when a save is retried after its insert committed", async () => {
    const { listFolderPage } = fakeDrive({
      root: [{ pdfs: [pdf("a"), pdf("b"), pdf("c")], folders: [{ id: "sub", name: "Sub" }] }],
      sub: [{ pdfs: [pdf("d"), pdf("e"), pdf("f")], folders: [] }],
    });
    const { saved, savePdfs } = collector({ failAfterInsertOnCall: 1 });
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits: { maxDepth: 5, maxFiles: 4 } });
    assert.equal(saved.length, 4);
    assert.equal(result.pdfsSaved, 4);
    assert.equal(result.stoppedAtFileLimit, true);
  });

  it("reports no note when no limit was hit", async () => {
    const { listFolderPage } = fakeDrive({ root: [{ pdfs: [pdf("a")], folders: [] }] });
    const { savePdfs } = collector();
    const result = await walkDriveFolder({ rootFolderId: "root", listFolderPage, savePdfs, limits });
    assert.equal(describeWalkLimits(result, limits), null);
  });
});
