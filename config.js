// Event Photo Finder – settings.
// Fill in GOOGLE_API_KEY once (see README.md, "1. Get a Google API key").
window.APP_CONFIG = {
  // Google Cloud API key with the Google Drive API turned on.
  // Restrict it to your website address in Google Cloud Console (HTTP referrer restriction).
  GOOGLE_API_KEY: "AIzaSyC2gaJ6JDtTsX7HwSOLCYlhki95M_sPZgs",

  // Optional: a default event folder, so attendees only need to upload a selfie.
  // You can also share a link like  https://your-site/?folder=FOLDER_ID
  DEFAULT_FOLDER_LINK: "",

  // Name of the face index file an organizer can put in the event folder
  // so attendees get instant results (see README.md, "Organizer: make search instant").
  INDEX_FILE_NAME: "photo-finder-index.json",

  // Size (longest side, in pixels) of the preview image used to find faces.
  // Bigger finds smaller faces in big group photos but is slower.
  THUMB_SIZE: 1280,
};
