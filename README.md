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
| Match | Compares the selfie's fingerprint with every face. A smaller distance means the same person is more likely | Browser only |
| Download | Gets the **original** full-size file from Drive (one by one, as a ZIP, or with the phone's share sheet) | Browser → Google |

Face model: `face-api` (SSD MobileNet detector + ResNet-34 face recognition, 99.4% on the LFW benchmark).
It is bundled in `models/` and `vendor/`, so the page does not depend on any other CDN.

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

1. After the photographers finish uploading, open the page and run one search (any selfie works).
   Tick **Thorough scan** for big group photos.
2. **For organizers → Download index file** saves `photo-finder-index.json`.
3. Upload that file into the **main** event folder in Drive.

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

- **Accuracy:** very good for clear, front-facing faces. It is weaker for faces smaller than about 40 px in a big
  group shot, strong side profiles, sunglasses, masks and heavy makeup. Use the **strictness slider**:
  "Strong match" results are almost always right. "Possible" results should be checked by eye.
  Adding 2–3 selfies (different angles, with and without glasses) helps more than anything else.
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
