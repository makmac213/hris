// Face matchers for time photos (docs/geofence-and-face.md). The company's face_match setting says whether one
// runs; this file says which. FACE_MATCHER=rekognition uses Amazon Rekognition CompareFaces, signed with AWS
// Signature Version 4 (no SDK). Anything else, or a failed call, leaves the punch for a person to check.
import "server-only";

import { createHash, createHmac } from "node:crypto";

export interface FaceMatcher {
  readonly name: string;
  /** Similarity 0 to 100 of the most similar face in `photo` to the face in `reference`; 0 when no face; null when it couldn't run. */
  compare(reference: Uint8Array, photo: Uint8Array): Promise<number | null>;
}

const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");
const hmac = (key: string | Buffer, s: string) => createHmac("sha256", key).update(s).digest();

export interface SignInput {
  method: string; host: string; path: string; query?: string; headers: Record<string, string>; body: string;
  region: string; service: string; accessKeyId: string; secretAccessKey: string; sessionToken?: string; amzDate: string; // YYYYMMDDTHHMMSSZ
}

/** AWS Signature Version 4. Returns the headers to send, Authorization included. */
export function signV4(x: SignInput): Record<string, string> {
  const date = x.amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...x.headers, host: x.host, "x-amz-date": x.amzDate };
  if (x.sessionToken) headers["x-amz-security-token"] = x.sessionToken;
  const names = Object.keys(headers).map((k) => k.toLowerCase()).sort();
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, " ")]));
  const canonical = [x.method, x.path, x.query ?? "", names.map((n) => `${n}:${lower[n]}\n`).join(""), names.join(";"), sha256(x.body)].join("\n");
  const scope = `${date}/${x.region}/${x.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", x.amzDate, scope, sha256(canonical)].join("\n");
  const key = hmac(hmac(hmac(hmac(`AWS4${x.secretAccessKey}`, date), x.region), x.service), "aws4_request");
  const signature = createHmac("sha256", key).update(toSign).digest("hex");
  return { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${x.accessKeyId}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

export function rekognition(env: Record<string, string | undefined> = process.env, fetcher: typeof fetch = fetch, clock: () => Date = () => new Date()): FaceMatcher | null {
  const region = env.AWS_REGION, accessKeyId = env.AWS_ACCESS_KEY_ID, secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!region || !accessKeyId || !secretAccessKey) return null;
  const host = `rekognition.${region}.amazonaws.com`;
  return {
    name: "rekognition",
    async compare(reference, photo) {
      // Rekognition accepts images up to 5 MB as bytes; time photos are capped at 2 MB.
      const body = JSON.stringify({ SourceImage: { Bytes: b64(reference) }, TargetImage: { Bytes: b64(photo) }, SimilarityThreshold: 0, QualityFilter: "AUTO" });
      const amzDate = clock().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
      const headers = signV4({
        method: "POST", host, path: "/", body, region, service: "rekognition", accessKeyId, secretAccessKey, sessionToken: env.AWS_SESSION_TOKEN, amzDate,
        headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "RekognitionService.CompareFaces" },
      });
      try {
        const res = await fetcher(`https://${host}/`, { method: "POST", headers, body, signal: AbortSignal.timeout(8000) });
        if (!res.ok) return null;
        const data = (await res.json()) as { FaceMatches?: { Similarity?: number }[] };
        return Math.max(0, ...(data.FaceMatches ?? []).map((m) => m.Similarity ?? 0));
      } catch {
        return null;
      }
    },
  };
}

let override: FaceMatcher | null | undefined;
/** Tests swap in a fake matcher. */
export const setFaceMatcher = (m: FaceMatcher | null | undefined) => { override = m; };

export function faceMatcher(): FaceMatcher | null {
  if (override !== undefined) return override;
  if (process.env.FACE_MATCHER === "rekognition") return rekognition();
  return null;
}
