const FEEDBACK_HEADERS = [
  "ID", "Submitted At", "Status", "Name", "Contact", "Event", "Overall Rating",
  "Photo Quality", "Video Quality", "Team Behaviour", "Delivery Time",
  "Value for Money", "What They Liked", "What to Improve", "Recommend",
  "Show Review Consent", "Photo Drive ID",
];
const ALLOWED_EVENTS = [
  "Wedding", "Engagement", "Baby shower / Seemantham", "Birthday", "House warming", "Other",
];

function doGet(e) {
  if (e && e.parameter && e.parameter.page === "admin") {
    return HtmlService.createHtmlOutputFromFile("Admin")
      .setTitle("Ela Capture · Review approvals");
  }

  const result = { ok: true, ...getPublishedReviews_() };
  const callback = e && e.parameter ? e.parameter.callback : "";
  if (callback) {
    if (!/^[A-Za-z_$][0-9A-Za-z_$]*$/.test(callback)) {
      return ContentService.createTextOutput("/* Invalid callback */")
        .setMimeType(ContentService.MimeType.JAVASCRIPT);
    }
    return ContentService.createTextOutput(`${callback}(${JSON.stringify(result)});`)
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}

function doPost(e) {
  let requestId = "";
  try {
    const payload = JSON.parse((e && e.parameter && e.parameter.payload) || "{}");
    requestId = String(payload.requestId || "");
    const result = saveFeedback_(payload);
    return postMessageResult_({
      type: "ela-feedback-result",
      nonce: requestId,
      ok: true,
      notificationSent: result.notificationSent,
    });
  } catch (error) {
    console.error(error);
    return postMessageResult_({
      type: "ela-feedback-result",
      nonce: requestId,
      ok: false,
      message: error instanceof Error ? error.message : "The feedback could not be saved.",
    });
  }
}

function postMessageResult_(result) {
  const encoded = JSON.stringify(result).replace(/</g, "\\u003c");
  return HtmlService.createHtmlOutput(
    `<!doctype html><meta charset="utf-8"><script>window.top.postMessage(${encoded}, "*");</script><p>Thank you.</p>`,
  ).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function getPublishedReviews_() {
  const sheet = getFeedbackSheet_();
  const rows = getRows_(sheet).filter((row) => row[2] === "Approved" && row[15] === true && String(row[12] || "").trim());
  const reviews = rows.map((row) => ({
    name: String(row[3]),
    event: String(row[5]),
    rating: Number(row[6]),
    review: String(row[12]),
    photo: row[16] ? `https://drive.google.com/uc?export=view&id=${encodeURIComponent(row[16])}` : "",
    submittedAt: row[1] instanceof Date ? row[1].toISOString() : String(row[1]),
  }));
  const rating = reviews.length
    ? reviews.reduce((sum, review) => sum + review.rating, 0) / reviews.length
    : 0;
  return { rating, count: reviews.length, items: reviews };
}

function saveFeedback_(payload) {
  const values = validateFeedback_(payload);
  const identity = values.contact.toLowerCase() || values.name.toLowerCase();
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  let photoId = "";
  try {
    const cache = CacheService.getScriptCache();
    const duplicateKey = Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, identity),
    );
    if (cache.get(`feedback:${duplicateKey}`)) {
      throw new Error("Please wait a moment before submitting another review.");
    }

    if (payload.photo) photoId = savePhoto_(payload.photo);
    const sheet = getFeedbackSheet_();
    const id = Utilities.getUuid();
    sheet.appendRow([
      id, new Date(), "Pending", sheetText_(values.name), sheetText_(values.contact), values.event,
      values.rating, values.ratings["Photo quality"], values.ratings["Video quality"],
      values.ratings["Team behaviour"], values.ratings["Delivery time"],
      values.ratings["Value for money"], sheetText_(values.liked), sheetText_(values.improve),
      values.recommend, values.consent, photoId,
    ]);
    cache.put(`feedback:${duplicateKey}`, id, 300);
    return { notificationSent: notifyOwner_(values, id) };
  } catch (error) {
    if (photoId) {
      try {
        DriveApp.getFileById(photoId).setTrashed(true);
      } catch (cleanupError) {
        console.error(`Could not remove unreferenced feedback photo ${photoId}: ${cleanupError}`);
      }
    }
    throw error;
  } finally {
    lock.releaseLock();
  }
}

function validateFeedback_(payload) {
  if (!payload || typeof payload !== "object") throw new Error("Please complete the feedback form.");
  const name = cleanText_(payload.name, 80, "Name");
  const contact = cleanText_(payload.contact || "", 120, "Contact");
  const event = cleanText_(payload.event, 60, "Event");
  const liked = cleanText_(payload.liked, 1000, "What you liked");
  const improve = cleanText_(payload.improve || "", 1000, "Improvement suggestion");
  const recommend = payload.recommend ? cleanText_(payload.recommend, 10, "Recommendation") : "";
  const rating = Number(payload.rating);
  const consent = payload.consent === true;
  const allowedRecommendations = ["Yes", "Maybe", "No"];

  if (!name) throw new Error("Please enter your name.");
  if (!ALLOWED_EVENTS.includes(event)) throw new Error("Please select a valid event type.");
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Please select a valid overall rating.");
  if (recommend && !allowedRecommendations.includes(recommend)) throw new Error("Please select a valid recommendation response.");
  if (!liked) throw new Error("Please tell us what you liked most.");
  if (contact && !/^(?:[^@\s]+@[^@\s]+\.[^@\s]+|\+?[\d ()-]{8,20})$/.test(contact)) {
    throw new Error("Please enter a valid phone number or email address.");
  }

  const ratings = payload.ratings;
  const metricNames = ["Photo quality", "Video quality", "Team behaviour", "Delivery time", "Value for money"];
  const validatedRatings = {};
  metricNames.forEach((metric) => {
    const rawValue = ratings && ratings[metric];
    if (rawValue === undefined || rawValue === null || rawValue === "") {
      validatedRatings[metric] = "";
      return;
    }
    const value = Number(rawValue);
    if (!Number.isInteger(value) || value < 1 || value > 5) throw new Error("Please check the service ratings.");
    validatedRatings[metric] = value;
  });

  return { name, contact, event, liked, improve, recommend, rating, consent, ratings: validatedRatings };
}

function sheetText_(value) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function cleanText_(value, maxLength, label) {
  if (typeof value !== "string") throw new Error(`${label} is required.`);
  const clean = value.trim();
  if (clean.length > maxLength) throw new Error(`${label} is too long.`);
  return clean;
}

function savePhoto_(photo) {
  const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp"];
  if (!photo || !allowedMimeTypes.includes(photo.mimeType) || typeof photo.data !== "string") {
    throw new Error("Please upload a JPEG, PNG, or WebP photo.");
  }
  const bytes = Utilities.base64Decode(photo.data);
  if (bytes.length > 1500000) throw new Error("Please choose a photo smaller than 1.5 MB.");
  const safeName = String(photo.name || "customer-review-photo")
    .replace(/[^\w.-]/g, "_")
    .slice(0, 100);
  const file = DriveApp.createFile(Utilities.newBlob(bytes, photo.mimeType, safeName));
  return file.getId();
}

function notifyOwner_(values, reviewId) {
  const properties = PropertiesService.getScriptProperties();
  const ownerEmail = properties.getProperty("OWNER_EMAIL");
  if (!ownerEmail) {
    console.error("Feedback was saved, but OWNER_EMAIL is not configured in script properties.");
    return false;
  }
  try {
    const adminUrl = `${ScriptApp.getService().getUrl()}?page=admin`;
    const contact = values.contact ? `Contact: ${values.contact}\n` : "";
    MailApp.sendEmail({
      to: ownerEmail,
      subject: `New Ela Capture feedback · ${values.rating}/5`,
      body: [
        "A customer submitted feedback for Ela Capture.",
        `Name: ${values.name}`,
        contact.trim(),
        `Event: ${values.event}`,
        `Rating: ${values.rating}/5`,
        `What they liked: ${values.liked}`,
        `What to improve: ${values.improve || "Not provided"}`,
        `Recommend: ${values.recommend}`,
        `Review ID: ${reviewId}`,
        "",
        "Sign in to the review approvals page to approve or reject it:",
        adminUrl,
      ].filter(Boolean).join("\n"),
    });
    return true;
  } catch (error) {
    console.error(`Feedback ${reviewId} was saved, but owner notification failed: ${error}`);
    return false;
  }
}

function adminListPendingReviews(token) {
  requireAdmin_(token);
  return getRows_(getFeedbackSheet_())
    .filter((row) => row[2] === "Pending")
    .map((row) => ({
      id: String(row[0]),
      submittedAt: row[1] instanceof Date ? row[1].toISOString() : String(row[1]),
      name: String(row[3]),
      contact: String(row[4] || ""),
      event: String(row[5]),
      rating: Number(row[6]),
      ratings: {
        "Photo quality": row[7] === "" ? null : Number(row[7]),
        "Video quality": row[8] === "" ? null : Number(row[8]),
        "Team behaviour": row[9] === "" ? null : Number(row[9]),
        "Delivery time": row[10] === "" ? null : Number(row[10]),
        "Value for money": row[11] === "" ? null : Number(row[11]),
      },
      liked: String(row[12] || ""),
      improve: String(row[13] || ""),
      recommend: String(row[14]),
      consent: row[15] === true,
      photoUrl: row[16] ? `https://drive.google.com/uc?export=view&id=${encodeURIComponent(row[16])}` : "",
    }))
    .reverse();
}

function adminSetReviewStatus(token, reviewId, status) {
  requireAdmin_(token);
  if (!["Approved", "Rejected"].includes(status)) throw new Error("Invalid review status.");
  const sheet = getFeedbackSheet_();
  const rows = getRows_(sheet);
  const index = rows.findIndex((row) => String(row[0]) === String(reviewId));
  if (index < 0) throw new Error("Review not found.");
  const row = rows[index];
  if (status === "Approved" && (row[15] !== true || !String(row[12] || "").trim())) {
    throw new Error("Only reviews with display consent and review text can be approved.");
  }
  if (row[16]) {
    DriveApp.getFileById(row[16]).setSharing(
      status === "Approved" ? DriveApp.Access.ANYONE_WITH_LINK : DriveApp.Access.PRIVATE,
      DriveApp.Permission.VIEW,
    );
  }
  sheet.getRange(index + 2, 3).setValue(status);
  return { ok: true, status };
}

function requireAdmin_(token) {
  const expected = PropertiesService.getScriptProperties().getProperty("ADMIN_TOKEN");
  if (!expected || expected.length < 32) throw new Error("The owner must configure a strong ADMIN_TOKEN in script properties.");
  if (typeof token !== "string" || token !== expected) throw new Error("Incorrect admin access token.");
}

function getFeedbackSheet_() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty("SHEET_ID");
  if (!spreadsheetId) throw new Error("The owner must configure SHEET_ID in script properties.");
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  let sheet = spreadsheet.getSheetByName("Feedback");
  if (!sheet) sheet = spreadsheet.insertSheet("Feedback");
  if (sheet.getLastRow() === 0) sheet.appendRow(FEEDBACK_HEADERS);
  return sheet;
}

function getRows_(sheet) {
  if (sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, FEEDBACK_HEADERS.length).getValues();
}
