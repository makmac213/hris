# Office geofence and face matching

Phase 17. Every punch already carries a live camera photo and GPS ([time-punches.md](time-punches.md)). Before this, nothing checked them: a time in from home looked the same as one at the office, and nobody compared the photo with the person. This adds both checks, and a place to review what they flag.

The principle: **a check flags, a person decides.** The geofence can refuse a punch only when the company turns that on and the person is clearly away. A face never refuses a punch.

## Office geofence

Each branch can have the office's position (latitude and longitude) and a radius. Admin and HR set them on **Time and pay > Punch review > Punch rules**, by typing the coordinates or standing at the entrance and using the device's location.

When a punch comes in, `checkLocation` in `lib/geofence.ts` measures the distance to the person's office (haversine) and gives it one of these statuses:

| Status | When | What happens |
| --- | --- | --- |
| At the office (`inside`) | Distance minus the GPS uncertainty (capped at the radius) is within the radius | Nothing |
| Outside the office (`outside`) | Clearly beyond the radius | Flagged; refused only in "Refuse outside" mode |
| Weak GPS (`weak_signal`) | Beyond the radius, but the fix is vaguer than the company's limit (100 m by default) | Flagged, never refused |
| Anywhere allowed (`anywhere`) | Checks are off, the person can work anywhere, or the branch is remote | Nothing |
| Office not set (`no_site`) | The branch has no position | Nothing; Punch rules shows which branches are missing one |

Why subtract the GPS uncertainty: phones indoors often report 30 to 60 metres off. Someone at the door with a 120 m fix is not "outside". The subtraction is capped at the radius, so a terrible fix can't stretch the fence to a kilometre; it becomes "Weak GPS" instead.

**Modes** (company-wide): Don't check, Flag for review (the default), or Refuse outside. In refuse mode, the person sees the distance before pressing Record, and the API answers 422 with the same message. They can file a time correction with the reason, as for any missed punch.

**Working anywhere:** people on field work, client sites or work from home can be marked on Punch rules. Their punches still carry GPS, but aren't checked.

Changing an office's position or radius doesn't re-check old punches. Each punch keeps the status and distance it was recorded with.

## Face matching

Off by default. When an admin turns it on:

1. **Consent.** Each person decides on their My time page. A face is personal data under the Data Privacy Act (RA 10173), so the company needs a stated purpose and the person's agreement; the company should also mention it in its privacy notice. Without consent, the photo is kept as before and nobody compares it (`no_consent`). Withdrawing deletes the reference photo.
2. **Reference photo.** HR picks one of the person's own punch photos as the reference, from Punch review. No separate upload: the reference is a photo taken by the same live-camera flow. Never their own.
3. **Matching.** Each punch photo is compared with the reference by a face matcher, after the photo is checked and before the record is saved. At or above the threshold (90% by default) it's `match`; below it's `mismatch`. If the matcher isn't set up, times out or fails, the punch is `review`: a person compares the two photos by eye. The punch is saved either way.

### The matcher

Set on the server, not per company:

| Variable | Value |
| --- | --- |
| `FACE_MATCHER` | `rekognition` |
| `AWS_REGION` | e.g. `ap-southeast-1` (Singapore, the nearest region with Rekognition) |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | An IAM user allowed `rekognition:CompareFaces` only |
| `AWS_SESSION_TOKEN` | Optional, for temporary credentials |

`lib/server/face.ts` calls Amazon Rekognition CompareFaces directly over HTTPS, signed with AWS Signature Version 4 (no SDK; the signer is tested against the AWS test suite). The photos are sent as bytes and not stored by Rekognition. Without these variables, face matching still works as a manual check. Another provider can be added behind the same `FaceMatcher` interface.

Hosting is paused, so this hasn't been run against AWS yet. Before turning it on: create the IAM user, set the variables, punch once with a known reference, and check the score on Punch review.

## Punch review

**Time and pay > Punch review** (admin and HR) and **Me > Team punches** (managers, for their direct reports) list flagged punches: outside the office, weak GPS, a face that didn't match, or a face nobody could compare. Each shows the photo next to the reference, the distance from the office with the GPS accuracy, a map link, and the similarity score.

- **Looks fine** clears it.
- **Note a problem** needs a note ("not the person in the photo; asked them to explain"). The punch stays as it is: review doesn't change time. Fixing time is a correction; misconduct goes through discipline with due process.
- A punch noted as a problem puts a flag on that person's payslip, so payroll sees it before finalizing.
- Nobody reviews their own punches.

## API

| Method | Path | Who |
| --- | --- | --- |
| GET | `/time-records/flagged?status=open\|reviewed\|all` | Admin, HR; managers for their reports |
| POST | `/time-records/{id}/review` `{ review: ok\|problem, note }` | Same; never their own |
| PUT | `/me/face-consent` `{ consent }` | The person |
| PUT | `/employees/{id}/face-reference` `{ time_record_id or null }` | Admin, HR; never their own |
| GET | `/employees/{id}/face-reference` | The person; whoever reviews their punches |
| GET, PATCH | `/timekeeping-settings` | Read: anyone; change: admin, HR |
| PATCH | `/branches/{id}` `{ latitude, longitude, geofence_radius_m }` | Admin, HR |
| PATCH | `/employees/{id}` `{ punch_anywhere }` | Admin, HR |

`POST /time-records` now returns `geofence`, `distance_m`, `face`, `face_score` and `location_message`.

## Data

Migration `0026_geofence_and_face_match.sql`, additive:

- `locations`: `latitude`, `longitude`, `geofence_radius_m` (both coordinates or neither; radius 25 to 5,000 m).
- `employees`: `punch_anywhere`, `face_consent_at`, `face_reference_path` (a reference needs consent).
- `time_records`: `geofence`, `distance_m`, `face`, `face_score`, `review`, `review_note`, `reviewed_by`, `reviewed_at`, with checks, and an index for the open review list.
- `timekeeping_settings`: one row per company, with the standard protections from 0019.

The reference photo path and consent are not directory fields: coworkers don't see them.

## Sample data

Face matching is on. Client Operations and Carlo Bautista agreed and have reference photos. To review: Paul Ignacio timed in from about 7 km away in Pasig; Cherry Mae Uy had a 420 m GPS fix; Kristine Dizon's photo scored 41%; the matcher was down for one of Liza Manalo's punches. Carlo's time out at a client's office was already marked fine by his manager. Nathan Cruz can record time anywhere (client visits).

## Not yet

- Liveness detection (a photo of a photo). The capture is live-camera only, which helps, but doesn't prove it.
- Wi-Fi or beacon checks as a second signal indoors.
- Re-checking old punches after an office moves.
- Notifying the manager as soon as a punch is flagged. Today the count shows in the navigation.
