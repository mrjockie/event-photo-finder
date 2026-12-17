# Find my event photos

A small web page that lets event attendees find **their own photos** in a shared Google Drive folder.

1. Open the page (organizers share one link that already points to the event folder).
2. Take or upload a selfie.
3. The page looks through **every sub-folder**, shows only the photos you are in (best matches first), and lets you
   preview, download one photo, download a ZIP of the selected photos, or save them to your phone.

**Privacy:** face matching runs inside the attendee's browser. The selfie is never uploaded anywhere.
The page has no server and no database. It reads the Drive folder directly with Google's public Drive API.

---

## How it works (in one minute)

| Step | What happens | Where |
|---|---|---|
| List | Reads all photos in the folder and its sub-folders (Google Drive API + an API key) | Browser → Google |
| Scan | Downloads a 1280-px preview of each photo, finds every face, turns each face into 128 numbers (a "face fingerprint") | Browser only |
| Learn | Photos where a face is *very* similar to your selfie (≥ 0.65) become extra references automatically: same day, same outfit, same light | Browser only |
| Match | Compares every face with all references (similarity 0–1). The cut-off adjusts itself: 0.52 with only a selfie, up to 0.60 once 10+ photos were learned | Browser only |
| Same moment | Photos by the same photographer within 20 s of a photo of you are shown in a separate "taken right before or after yours" section. Your face may be hidden (mid-swing, turned away), so you decide with ✓ Me / ✗ Not me. Uses the photo's capture time from Drive, so no extra download | Browser only |
| Feedback | "✓ Me" adds a photo as a reference; "✗ Not me" hides it and pushes away similar faces | Browser only |
| Download | Gets the **original** full-size file from Drive (one by one, as a ZIP, or with the phone's share sheet) | Browser → Google |

Face models, all bundled in `models/` and `vendor/` (no other CDN needed):

| Job | Model | License |
|---|---|---|
| Find faces + 68 face points | face-api (SSD MobileNet v1, landmark-68) | MIT |
| **Face fingerprint and match** | **SFace** from OpenCV Zoo (2021dec), run with ONNX Runtime Web | **Apache-2.0** (fine for company use) |

SFace is used in two versions with the same accuracy (their fingerprints agree 99.5%):
- `sface_small.onnx` (10 MB, 8-bit): for selfies, and when the organizer's index exists. Phones download little.
- `sface_fast.onnx` (39 MB): only for scans of more than 20 new photos. About 5× faster, downloaded once, then cached.

### How the matching was tuned (real event, December 2026)

Tested on a real 3,048-photo golf event (6,131 faces) with one attendee's photo as the reference.
The correct answer list was made by looking at every candidate by eye: 46 photos of that person.

| Method | Photos of the person found | Photos of other people shown |
|---|---|---|
| Earlier version (fixed cut-off 0.36) | 45 / 46 | 93 |
| Same model, best fixed cut-off | 39 / 46 | 1 |
| **Current: auto-learning + self-adjusting cut-off** | **46 / 46** | **2** |

Why the earlier version showed so many wrong people: at a company event many attendees look alike to a face model
(same age group, glasses, goatee, same event polo), and other men scored up to 0.53 against the selfie.
The cut-off 0.36 came from OpenCV's tests on Western celebrity photos and was far too low here.
Auto-learning fixes the trade-off: the person's own event photos (other clothes, other light) find the photos the selfie alone misses.
It only learns from faces scoring ≥ 0.65, well above the highest score of another person (0.53), so it does not drift to look-alikes.

Faces hidden by the swing, a cap or a turned head cannot be found by any face model.
Photographers shoot bursts, though, so these photos sit seconds away from a photo where the face *is* visible.
On the same event, the "same moment" section (same photographer folder and camera, ±20 s) found **all 9 such photos of the person
among 20 shown**, 8 of them in the first 10 places, without using any face. A wider window only adds checking work:
±30 s shows 35 and ±60 s shows 54, for the same 9. (These numbers include the bursts around the 2 wrong matches;
"✗ Not me" on a wrong match also removes its burst.)
Photos where a clear face (≥ 60 px) scores low against you are moved to the end of that section, not hidden:
hiding them would have lost 1 of the 9 (the person was in the background behind someone else's clear face).

Outfit matching was considered and rejected as a match rule: many attendees wore the same event polo, and one photo
showed another man with the *identical* outfit (same cap, polo and arm sleeves), in a different golf cart. Outfit is
only safe as a human check, which is what the "same moment" section gives.
These settings come from one event. If another event gives many wrong results, use the slider, "✗ Not me", and tell the developer.

Faces too small, turned away or hidden are not found at all (554 of the 3,048 test photos had no detectable face).

The SFace file is byte-identical to OpenCV's official release (SHA-256 `0ba9fbfa01b5270c…`).
The two files here are that model with unused graph inputs removed, and an 8-bit copy made with ONNX Runtime's `quantize_dynamic`.

**Measured accuracy** (61 photos of 13 people from the deepface test set; "found" = share of true pairs found when only 1 in 1,000 wrong pairs is allowed):

| Face size | Old engine (face-api) | New engine (SFace) |
|---|---|---|
| Normal portrait | 100% | 100% |
| ~60 px (middle of a group photo) | 96.2% | 100% |
| ~40 px (back of a group photo) | 93.2% | 100% |

This test set is small and mostly Western faces, so accuracy on real event photos will be lower than these numbers.
The best ways to improve results at an event are the "✓ Me" / "✗ Not me" buttons and 2–3 selfies.

**Speed:** about 0.3–1 second per photo on a normal laptop or phone.
A 2,000-photo event can take 10–30 minutes on a phone for the **first** search.
That is why the organizer index (below) matters.

---

## Setup (one time, about 15 minutes)

### 1. Get a Google API key
1. Go to <https://console.cloud.google.com/>, create a project (for example "event-photo-finder").
2. **APIs & Services → Library →** search "Google Drive API" **→ Enable**.
3. **APIs & Services → Credentials → Create credentials → API key.**
4. Click the key and set:
   - *Application restrictions:* **Websites**, then add your site address, e.g. `https://yourname.github.io/*`
   - *API restrictions:* **Restrict key → Google Drive API**
5. Paste the key into `config.js` → `GOOGLE_API_KEY`.

An API key can only read files that are already shared as "Anyone with the link". It cannot see anything private.
The website restriction stops other sites from using your key.

### 2. Put the page online
It must be served over **https** (opening `index.html` as a file will not work). Any static hosting works:
- **GitHub Pages:** create a repository, upload this folder, then *Settings → Pages → Deploy from branch*.
- **Netlify / Cloudflare Pages:** drag the folder onto their "deploy" page.
- **Your company web server:** copy the folder. No server code is needed.

### 3. For each event
1. Share the photo folder in Drive as **"Anyone with the link – Viewer"**.
2. Open the page, paste the folder link, then use **For organizers → Copy link for attendees**.
   That gives `https://your-site/?folder=FOLDER_ID`. Attendees who open it only need to add a selfie.

---

## Organizer: make search instant for everyone

Without an index, **every** attendee's browser scans every photo.
With an index, the scan happens once:

1. After the photographers finish uploading, open the page with the event folder.
   Tick **Thorough scan** for big group photos.
2. **For organizers → Build index file**. No selfie is needed. It scans every face, then saves `photo-finder-index.json`.
3. Upload that file into the **main** event folder in Drive.

Index files made before the SFace update (version 1) are ignored. Build a new one.

After that, attendees get results in seconds. Photos added later are scanned automatically, and only those.
Re-upload a fresh index when many new photos have been added.

> The index contains face fingerprints of everyone in the photos. These are numbers, not images, but they still count as biometric data.
> Keep it only in the event folder, and delete it together with the photos when the retention period ends.

---

## Privacy and compliance notes (Indonesia, UU PDP No. 27/2022)

- Biometric data is *specific personal data* under UU PDP. This design keeps it to a minimum:
  the selfie is processed only on the attendee's device, and nothing is sent to any server you operate.
- The optional index file is the only stored biometric data. Treat it like the photos: tell attendees at registration
  that event photos will be shared and searchable by face, give a contact for removal requests, and set a retention period.
- Each attendee's browser keeps its scan results (face fingerprints, no images) in local storage to make the next visit faster.
  These can be cleared with the browser's "clear site data".

---

## Limits and tips

- **Accuracy:** very good for clear, front-facing faces. It is weaker for faces smaller than about 30 px in a big
  group shot, strong side profiles, sunglasses, masks and heavy makeup. Use the **strictness slider**:
  "Strong match" results are almost always right. "Possible" results should be checked by eye.
  Tap **✓ Me** on 2–3 correct photos: the event photos (same outfit, same light) then work as extra selfies.
  Tap **✗ Not me** on look-alikes, so similar faces are pushed away.
- **Google download limits:** Google limits how often one public file can be downloaded per day.
  If a very popular photo fails, try again later or open it in Drive.
- **HEIC / RAW photos:** these are found through Drive's preview images, and the originals download fine.
- **Large ZIPs** are split automatically (about 900 MB per part on a computer, 300 MB on a phone).
- **Phones:** "Save to phone" opens the share sheet 10 photos at a time. Choose "Save images" to put them in the gallery.

## Files

```
index.html      page and styles
app.js          all logic (Drive listing, face scan, matching, downloads, index)
config.js       your API key and options
vendor/         face-api 1.7.15 (includes TensorFlow.js), JSZip 3.10.1
models/         face detection, landmark and recognition weights (~12 MB, loaded once and then cached)
```
