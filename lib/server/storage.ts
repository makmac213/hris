// File storage (docs/security-audit.md, H5). Buckets are private: people upload and download only through
// short-lived signed URLs that the API creates after its own permission checks. In memory mode, uploads are
// simulated with putMemoryObject so tests can check the same rules.
import "server-only";

import { dataMode } from "./repo";
import { serviceClient } from "./repo/supabase";

export const DOCUMENTS_BUCKET = "employee-documents";
export const TIME_PHOTOS_BUCKET = "time-photos";
export const DOWNLOAD_URL_SECONDS = 60;

export interface StoredObject { size: number; head: Uint8Array }

export interface FileStore {
  /** A URL the browser PUTs the file to, valid for this one path. */
  uploadUrl(bucket: string, path: string): Promise<{ url: string; token: string | null }>;
  /** The uploaded object's real size and first bytes, or null if nothing was uploaded. */
  inspect(bucket: string, path: string): Promise<StoredObject | null>;
  /** A download URL that expires in DOWNLOAD_URL_SECONDS. With a filename it saves the file instead of opening it. */
  downloadUrl(bucket: string, path: string, filename: string | null): Promise<string>;
  /** The whole object, for server-side work such as face matching. null if missing. */
  read(bucket: string, path: string): Promise<Uint8Array | null>;
  /** Deletes objects. Missing ones are ignored. */
  remove(bucket: string, paths: string[]): Promise<void>;
}

const memoryObjects = new Map<string, Uint8Array>();
/** Tests and local development: stands in for a browser upload to a signed URL. */
export const putMemoryObject = (bucket: string, path: string, bytes: Uint8Array) => { memoryObjects.set(`${bucket}/${path}`, bytes); };
export const resetMemoryObjects = () => memoryObjects.clear();

const memoryStore: FileStore = {
  async uploadUrl(bucket, path) { return { url: `memory://${bucket}/${path}`, token: null }; },
  async inspect(bucket, path) {
    const b = memoryObjects.get(`${bucket}/${path}`);
    return b ? { size: b.byteLength, head: b.slice(0, 16) } : null;
  },
  async downloadUrl(bucket, path) { return `memory://${bucket}/${path}`; },
  async read(bucket, path) { return memoryObjects.get(`${bucket}/${path}`) ?? null; },
  async remove(bucket, paths) { for (const p of paths) memoryObjects.delete(`${bucket}/${p}`); },
};

const supabaseStore: FileStore = {
  async uploadUrl(bucket, path) {
    const { data, error } = await serviceClient().storage.from(bucket).createSignedUploadUrl(path);
    if (error || !data) throw new Error(`storage upload url: ${error?.message}`);
    return { url: data.signedUrl, token: data.token };
  },
  async inspect(bucket, path) {
    const { data, error } = await serviceClient().storage.from(bucket).download(path);
    if (error || !data) return null;
    const bytes = new Uint8Array(await data.slice(0, 16).arrayBuffer());
    return { size: data.size, head: bytes };
  },
  async downloadUrl(bucket, path, filename) {
    const { data, error } = await serviceClient().storage.from(bucket).createSignedUrl(path, DOWNLOAD_URL_SECONDS, filename ? { download: filename } : undefined);
    if (error || !data) throw new Error(`storage download url: ${error?.message}`);
    return data.signedUrl;
  },
  async read(bucket, path) {
    const { data, error } = await serviceClient().storage.from(bucket).download(path);
    if (error || !data) return null;
    return new Uint8Array(await data.arrayBuffer());
  },
  async remove(bucket, paths) {
    for (let i = 0; i < paths.length; i += 100) {
      const { error } = await serviceClient().storage.from(bucket).remove(paths.slice(i, i + 100));
      if (error) throw new Error(`storage remove: ${error.message}`);
    }
  },
};

export const fileStore = (): FileStore => (dataMode() === "supabase" ? supabaseStore : memoryStore);
