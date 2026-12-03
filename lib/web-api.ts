"use client";
// The signed-in web app saves through /api/v1 (docs/web-sign-in.md, step 2), with the person's own session token,
// so every save passes the same checks as any other API call. Nothing here runs in the prototype.

import { browserAuthClient } from "./supabase/browser";

let client: ReturnType<typeof browserAuthClient> | null = null;
const auth = () => (client ??= browserAuthClient());

/**
 * How saves reach the server. In the browser: fetch with the Supabase session and Storage signed uploads. Tests swap
 * in one that calls the API handler directly (tests/web-saves.test.ts), so every store save is checked against the API.
 */
export interface Transport {
  send(method: string, path: string, body: unknown): Promise<Response>;
  upload(bucket: string, path: string, token: string, file: Blob, contentType: string): Promise<boolean>;
  state(): Promise<unknown | null>;
}

const browserTransport: Transport = {
  async send(method, path, body) {
    const { data } = await auth().auth.getSession();
    const token = data.session?.access_token;
    if (!token) throw new SaveError("You're signed out. Sign in again to save.");
    return fetch(`/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  },
  async upload(bucket, path, token, file, contentType) {
    const { error } = await auth().storage.from(bucket).uploadToSignedUrl(path, token, file, { contentType });
    return !error;
  },
  async state() {
    const res = await fetch("/auth/state", { cache: "no-store" });
    return res.ok ? res.json() : null;
  },
};
let transport = browserTransport;
/** Tests only. */
export const setTransport = (t: Transport | null) => { transport = t ?? browserTransport; };

/** The API's error message, ready to show. */
export class SaveError extends Error {}

export async function api<T = unknown>(method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const res = await transport.send(method, path, body);
  const text = await res.text();
  const json = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const err = json?.error;
    const fields = err?.details ? Object.values(err.details as Record<string, string>).join(" ") : "";
    throw new SaveError(fields || err?.message || `Saving failed (${res.status}).`);
  }
  return json as T;
}

/** Sends a time photo (a data URL from the camera) to the private bucket and returns where it went. */
export async function uploadTimePhoto(dataUrl: string): Promise<string> {
  const blob = await (await fetch(dataUrl)).blob();
  const up = await api<{ photo_path: string; upload_token: string }>("POST", "/time-records/photos", {});
  if (!(await transport.upload("time-photos", up.photo_path, up.upload_token, blob, blob.type || "image/jpeg"))) throw new SaveError("The photo didn't upload. Check your connection and try again.");
  return up.photo_path;
}

/** What the server says this person may see now (lib/visibility.ts), after a save. */
export async function fetchState<T>(): Promise<T | null> {
  return (await transport.state()) as T | null;
}

/** Uploads a 201 file document to the private bucket through a signed URL and returns its upload id. */
export async function uploadDocument(employeeId: string, name: string, file: Blob): Promise<string> {
  const up = await api<{ upload_id: string; path: string; upload_token: string; content_type: string }>("POST", `/employees/${encodeURIComponent(employeeId)}/documents/uploads`, { name, size_bytes: file.size });
  if (!(await transport.upload("employee-documents", up.path, up.upload_token, file, up.content_type))) throw new SaveError("The file didn't upload. Check your connection and try again.");
  return up.upload_id;
}
