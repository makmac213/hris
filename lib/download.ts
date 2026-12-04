"use client";
// Saves a file built in the browser (lib/filings.ts): the prototype and the signed-in app both download the same bytes.
import type { FileOut } from "./filings";

export function saveFile(f: FileOut) {
  const blob = new Blob([f.body as BlobPart], { type: f.contentType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = f.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
