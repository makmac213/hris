"use client";

import { useCurrentUser } from "@/lib/store";
import { DocumentFile } from "./DocumentFile";

/** Your own 201 file: what HR needs from you, and uploading it. */
export function MyDocumentsView() {
  const { employee: me } = useCurrentUser();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>My documents</h1>
          <p className="muted">Your 201 file. Upload what’s missing or expiring; HR checks each one.</p>
        </div>
      </header>
      <DocumentFile employee={me} />
    </div>
  );
}
