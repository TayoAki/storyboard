import { cleanText, type DriveApp } from "@app/core";
import type { AppsClient, AppTarget } from "@app/db";

/**
 * A drive, whichever it is. Written from the published descriptions of the
 * actions (GOOGLEDRIVE_…, ONE_DRIVE_… at Composio). NOT run against a real
 * drive yet: if a field is called differently, this is the file to change.
 */
export type RemoteFolder = { id: string; name: string };
export type Drive = {
  /** The folders inside one, or at the top. */
  folders(parent: string | null): Promise<RemoteFolder[]>;
  /** The id of a folder by its path. What is not there yet is made. */
  ensure(path: string): Promise<string>;
  put(folderId: string, file: { name: string; type: string; content: Buffer }): Promise<{ id: string; url: string | null; name: string }>;
  move(fileId: string, folderId: string): Promise<void>;
  /** To the trash of the drive, where the person can get it back. */
  remove(fileId: string): Promise<void>;
};
/** The folder a file was meant for is not there any more. */
export class FolderGone extends Error {}

const list = (data: any): any[] => [data?.files, data?.value, data?.folders, data?.items, data].find(Array.isArray) ?? [];
const folder = (item: any): RemoteFolder[] => (item?.id && item.trashed !== true ? [{ id: String(item.id), name: cleanText(String(item.name ?? ""), 200).trim() || "(no name)" }] : []);
const link = (url: unknown) => (typeof url === "string" && /^https:\/\//.test(url) ? url.slice(0, 1000) : null);
const idOf = (data: any): string => {
  const id = data?.id ?? data?.file?.id ?? data?.folder?.id;
  if (!id) throw new Error("The drive did not say what it made.");
  return String(id);
};
const byName = (folders: RemoteFolder[]) => folders.sort((a, b) => a.name.localeCompare(b.name));
async function walk(path: string, top: string, step: (parent: string, name: string) => Promise<string>): Promise<string> {
  let parent = top;
  for (const name of path.split("/")) parent = await step(parent, name);
  return parent;
}
/** Google takes files up to this size in one go. */
const IN_ONE_GO = 5 * 1024 * 1024;

function googleDrive(apps: AppsClient, target: AppTarget): Drive {
  const call = (name: string, values: object) => apps.call(target, name, values);
  return {
    folders: async (parent) => byName(list(await call("GOOGLEDRIVE_FIND_FOLDER", { parent_folder_id: parent ?? "root", page_size: 200 })).flatMap(folder)),
    ensure: (path) => walk(path, "root", async (parent, name) => {
      const [found] = list(await call("GOOGLEDRIVE_FIND_FOLDER", { name_exact: name, parent_folder_id: parent })).flatMap(folder).filter((entry) => entry.name === name);
      return found?.id ?? idOf(await call("GOOGLEDRIVE_CREATE_FOLDER", { name, ...(parent === "root" ? {} : { parent_id: parent }) }));
    }),
    async put(folderId, file) {
      const action = file.content.length > IN_ONE_GO ? "GOOGLEDRIVE_RESUMABLE_UPLOAD" : "GOOGLEDRIVE_UPLOAD_FILE";
      const made = await call(action, { file_to_upload: await apps.upload("googledrive", action, file), folder_to_upload_to: folderId });
      const id = idOf(made);
      // A folder that is gone is not refused there: the file lands at the top of the drive. It is taken away again.
      if (Array.isArray(made.parents) && made.parents.length > 0 && !made.parents.includes(folderId)) {
        await call("GOOGLEDRIVE_TRASH_FILE", { file_id: id });
        throw new FolderGone();
      }
      return { id, url: link(made.webViewLink) ?? `https://drive.google.com/file/d/${encodeURIComponent(id)}/view`, name: String(made.name ?? file.name) };
    },
    move: async (fileId, folderId) => void (await call("GOOGLEDRIVE_MOVE_FILE", { file_id: fileId, add_parents: folderId })),
    remove: async (fileId) => void (await call("GOOGLEDRIVE_TRASH_FILE", { file_id: fileId })),
  };
}

function oneDrive(apps: AppsClient, target: AppTarget): Drive {
  const call = (name: string, values: object) => apps.call(target, name, values);
  return {
    folders: async (parent) => byName(list(await call("ONE_DRIVE_ONEDRIVE_FIND_FOLDER", { folder: parent ?? "/", top: 200 })).flatMap(folder)),
    ensure: (path) => walk(path, "/", async (parent, name) => {
      const [found] = list(await call("ONE_DRIVE_ONEDRIVE_FIND_FOLDER", { folder: parent, name })).flatMap(folder).filter((entry) => entry.name.toLowerCase() === name.toLowerCase());
      return found?.id ?? idOf(await call("ONE_DRIVE_ONEDRIVE_CREATE_FOLDER", { name, parent_folder: parent, conflict_behavior: "fail" }));
    }),
    async put(folderId, file) {
      const made = await call("ONE_DRIVE_ONEDRIVE_UPLOAD_FILE", { file: await apps.upload("one_drive", "ONE_DRIVE_ONEDRIVE_UPLOAD_FILE", file), folder: folderId, conflict_behavior: "rename" });
      return { id: idOf(made), url: link(made.webUrl), name: String(made.name ?? file.name) };
    },
    move: async (fileId, folderId) => void (await call("ONE_DRIVE_MOVE_ITEM", { itemId: fileId, parentReference: { id: folderId } })),
    remove: async (fileId) => void (await call("ONE_DRIVE_DELETE_ITEM", { item_id: fileId })),
  };
}

/** A drive that is not there, for looking at the screens with a sample mailbox. */
export const sampleDrive: Drive = {
  folders: async (parent) => (parent === null ? ["Clients", "Finance", "House"].map((name) => ({ id: `sample:${name}`, name })) : parent === "sample:Finance" ? ["Invoices", "Receipts", "Tax"].map((name) => ({ id: `sample:Finance/${name}`, name })) : []),
  ensure: async (path) => `sample:${path}`,
  put: async (_folder, file) => ({ id: `sample:${file.name}`, url: null, name: file.name }),
  move: async () => {},
  remove: async () => {},
};
export const driveFor = (app: DriveApp, apps: AppsClient, target: AppTarget): Drive => (app === "one_drive" ? oneDrive : googleDrive)(apps, target);
