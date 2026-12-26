/**
 * One file holding a backup and the files saved with it, for keeping a copy away
 * from the server:
 *
 *   "KOSTSET1" (8) | header length (4, big endian) | header (JSON) | database | files
 *
 * The database and each file are the bytes kept on the server, so an encrypted
 * backup stays encrypted and each part is authenticated by its own seal. The
 * header is not sealed: it holds sizes, checksums and the server's own file names,
 * nothing from the household.
 */
import { createHash } from "node:crypto";
import type { UploadFile } from "./backup-files";

const MAGIC = Buffer.from("KOSTSET1", "ascii");
const HEADER_START = MAGIC.length + 4;
const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

interface Part { size: number; sha256: string }
interface Header { database: Part; files: Array<Part & { path: string }> }

export const isBackupBundle = (payload: Buffer): boolean => payload.subarray(0, MAGIC.length).equals(MAGIC);

/** A relative name with forward slashes that cannot point outside the directory it is put in. */
const safePath = (path: unknown): path is string => typeof path === "string"
  && path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/[\\:\0]/.test(part));

export function packBackupBundle(database: Buffer, files: UploadFile[]): Buffer {
  const part = (content: Buffer): Part => ({ size: content.length, sha256: sha256(content) });
  const header = Buffer.from(JSON.stringify({
    database: part(database),
    files: files.map((file) => ({ path: file.path, ...part(file.content) })),
  } satisfies Header), "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(header.length);
  return Buffer.concat([MAGIC, length, header, database, ...files.map((file) => file.content)]);
}

/** The stored database and files of a bundle. Throws when any part is damaged or missing. */
export function unpackBackupBundle(bundle: Buffer): { database: Buffer; files: UploadFile[] } {
  const damaged = () => new Error("The backup file is damaged or incomplete.");
  if (!isBackupBundle(bundle) || bundle.length < HEADER_START) throw damaged();
  const headerEnd = HEADER_START + bundle.readUInt32BE(MAGIC.length);
  if (headerEnd > bundle.length) throw damaged();
  const header = JSON.parse(bundle.subarray(HEADER_START, headerEnd).toString("utf8")) as Header;

  let offset = headerEnd;
  const take = (part: Part) => {
    if (!Number.isSafeInteger(part.size) || part.size < 0 || offset + part.size > bundle.length) throw damaged();
    const content = bundle.subarray(offset, offset + part.size);
    offset += part.size;
    if (sha256(content) !== part.sha256) throw damaged();
    return content;
  };
  const database = take(header.database);
  const files = header.files.map((file) => {
    if (!safePath(file.path)) throw damaged();
    return { path: file.path, content: take(file) };
  });
  if (offset !== bundle.length) throw damaged();
  return { database, files };
}
