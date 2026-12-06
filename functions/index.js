/**
 * Head Comparison Feedback — Firebase Cloud Functions
 * Project: groupbet-6a7c0
 *
 * POST /submitVote
 * Body (JSON): { headId, rating, comment, belovedByCommunity, sessionId, reviewer }
 * Response:    { ok: true } | { ok: false, error: string }
 *
 * GET /getVotes?reviewer=NAME
 * Response:    { ok: true, reviewerVotes: [...], otherVotes: [...], animationMarks: [headId,...] }
 *
 * POST /setAnimationMark
 * Body (JSON): { reviewer, headId, marked: true|false }
 * Response:    { ok: true } | { ok: false, error: string }
 *
 * GET /getAnimationMarks
 * Response:    { ok: true, marks: [{ reviewer, headId }, ...] }
 *
 * Business rules:
 *   - reviewer must be in VALID_REVIEWERS allowlist
 *   - rating 1–5
 *   - comment max 500 chars
 *   - max 20 beloved per reviewer (across all submissions)
 *   - one vote per (reviewer, headId) — updates in-place on re-submit
 */

const { onRequest } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

initializeApp();
const db = getFirestore();

const VALID_REVIEWERS = ["Ana", "Luka007", "rainbo1239", "FileSaved", "telemuhguppies", "ck"];
const MAX_BELOVED_PER_REVIEWER = 20;
const MAX_COMMENT_LENGTH = 500;

const FUNCTION_OPTS = {
  cors: true,
  invoker: "public",
  region: "us-central1",
  timeoutSeconds: 30,
  memory: "256MiB",
};

// ---------------------------------------------------------------------------
// POST /submitVote
// ---------------------------------------------------------------------------
exports.submitVote = onRequest(FUNCTION_OPTS, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = req.body || {};
  const {
    headId: rawHeadId,
    rating: rawRating,
    comment: rawComment = "",
    belovedByCommunity: rawBeloved = false,
    sessionId: rawSessionId = "",
    reviewer: rawReviewer,
  } = body;

  const headId = typeof rawHeadId === "string" ? rawHeadId.trim() : "";
  if (!headId) return res.status(400).json({ ok: false, error: "Missing headId" });

  const rating = parseInt(rawRating, 10);
  if (isNaN(rating) || rating < 1 || rating > 5) {
    return res.status(400).json({ ok: false, error: "Rating must be 1–5" });
  }

  const reviewer = typeof rawReviewer === "string" ? rawReviewer.trim() : "";
  if (!reviewer || !VALID_REVIEWERS.includes(reviewer)) {
    return res.status(400).json({ ok: false, error: "Missing or invalid reviewer" });
  }

  const comment = (typeof rawComment === "string" ? rawComment : "").trim().slice(0, MAX_COMMENT_LENGTH);
  const belovedByCommunity = !!rawBeloved;
  const sessionId = (typeof rawSessionId === "string" ? rawSessionId : "").trim().slice(0, 100);

  try {
    const dedupKey = `${reviewer}_${headId}`;
    const dedupRef = db.collection("reviewer_votes").doc(dedupKey);
    const dedupSnap = await dedupRef.get();

    // --- UPDATE path: reviewer already has a vote for this head ---
    if (dedupSnap.exists) {
      const { voteId } = dedupSnap.data();
      const existingRef = db.collection("votes").doc(voteId);

      // Only check beloved cap if flipping false → true
      if (belovedByCommunity) {
        const existingSnap = await existingRef.get();
        const wasAlreadyBeloved = existingSnap.exists && existingSnap.data().belovedByCommunity === true;
        if (!wasAlreadyBeloved) {
          const belovedSnap = await db
            .collection("votes")
            .where("reviewer", "==", reviewer)
            .where("belovedByCommunity", "==", true)
            .get();
          if (belovedSnap.size >= MAX_BELOVED_PER_REVIEWER) {
            return res.status(400).json({
              ok: false,
              error: `Maximum ${MAX_BELOVED_PER_REVIEWER} heads can be marked beloved per reviewer.`,
            });
          }
        }
      }

      await existingRef.update({
        rating,
        comment,
        belovedByCommunity,
        sessionId,
        updatedAt: FieldValue.serverTimestamp(),
        clientTs: Date.now(),
      });
      return res.status(200).json({ ok: true });
    }

    // --- beloved cap (new vote only) ---
    if (belovedByCommunity) {
      const belovedSnap = await db
        .collection("votes")
        .where("reviewer", "==", reviewer)
        .where("belovedByCommunity", "==", true)
        .get();
      if (belovedSnap.size >= MAX_BELOVED_PER_REVIEWER) {
        return res.status(400).json({
          ok: false,
          error: `Maximum ${MAX_BELOVED_PER_REVIEWER} heads can be marked beloved per reviewer.`,
        });
      }
    }

    // --- INSERT path: transactional write ---
    const voteRef = db.collection("votes").doc();
    await db.runTransaction(async (tx) => {
      const freshDedup = await tx.get(dedupRef);
      if (freshDedup.exists) {
        throw Object.assign(new Error("RACE_DUPLICATE"), { code: "RACE_DUPLICATE" });
      }
      tx.set(voteRef, {
        headId,
        reviewer,
        rating,
        comment,
        belovedByCommunity,
        sessionId,
        submittedAt: FieldValue.serverTimestamp(),
        clientTs: Date.now(),
      });
      tx.set(dedupRef, {
        reviewer,
        headId,
        voteId: voteRef.id,
        createdAt: FieldValue.serverTimestamp(),
      });
    });

    return res.status(200).json({ ok: true });
  } catch (err) {
    if (err.code === "RACE_DUPLICATE") {
      return res.status(200).json({ ok: true });
    }
    console.error("submitVote error:", err);
    return res.status(500).json({ ok: false, error: "Server error. Please try again." });
  }
});

// ---------------------------------------------------------------------------
// GET /getVotes?reviewer=NAME
// Returns the reviewer's own votes (with comments) + a summary of all other
// reviewers' ratings per head (no comments, just reviewer+rating).
// ---------------------------------------------------------------------------
exports.getVotes = onRequest(FUNCTION_OPTS, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const reviewer = typeof req.query.reviewer === "string" ? req.query.reviewer.trim() : "";
  if (!reviewer || !VALID_REVIEWERS.includes(reviewer)) {
    return res.status(400).json({ ok: false, error: "Missing or invalid reviewer" });
  }

  try {
    // Fetch all votes in one pass to minimise reads
    const allSnap = await db.collection("votes").get();

    const reviewerVotes = [];
    const otherVotes = [];

    allSnap.forEach((doc) => {
      const d = doc.data();
      if (!d.headId || !d.reviewer) return;
      if (d.reviewer === reviewer) {
        reviewerVotes.push({
          headId: d.headId,
          rating: d.rating,
          comment: d.comment || "",
          belovedByCommunity: !!d.belovedByCommunity,
        });
      } else {
        otherVotes.push({
          headId: d.headId,
          reviewer: d.reviewer,
          rating: d.rating,
          belovedByCommunity: !!d.belovedByCommunity,
        });
      }
    });

    // Fetch animation marks for this reviewer
    const animSnap = await db.collection("animation_marks")
      .where("reviewer", "==", reviewer).get();
    const animationMarks = animSnap.docs.map((d) => d.data().headId);

    return res.status(200).json({ ok: true, reviewerVotes, otherVotes, animationMarks });
  } catch (err) {
    console.error("getVotes error:", err);
    return res.status(500).json({ ok: false, error: "Server error. Please try again." });
  }
});

// ---------------------------------------------------------------------------
// POST /setAnimationMark
// Body: { reviewer, headId, marked: true|false }
// ---------------------------------------------------------------------------
exports.setAnimationMark = onRequest(FUNCTION_OPTS, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body = req.body || {};
  const reviewer = typeof body.reviewer === "string" ? body.reviewer.trim() : "";
  const headId   = typeof body.headId   === "string" ? body.headId.trim()   : "";
  const marked   = !!body.marked;

  if (!reviewer || !VALID_REVIEWERS.includes(reviewer)) {
    return res.status(400).json({ ok: false, error: "Missing or invalid reviewer" });
  }
  if (!headId) {
    return res.status(400).json({ ok: false, error: "Missing headId" });
  }

  try {
    const docId = `${reviewer}_${headId}`;
    const ref = db.collection("animation_marks").doc(docId);
    if (marked) {
      await ref.set({ reviewer, headId, updatedAt: FieldValue.serverTimestamp() });
    } else {
      await ref.delete();
    }
    return res.status(200).json({ ok: true });
  } catch (err) {
    console.error("setAnimationMark error:", err);
    return res.status(500).json({ ok: false, error: "Server error. Please try again." });
  }
});

// ---------------------------------------------------------------------------
// GET /getAnimationMarks
// Returns all animation marks from real reviewers (for the viewer page)
// ---------------------------------------------------------------------------
exports.getAnimationMarks = onRequest(FUNCTION_OPTS, async (req, res) => {
  if (req.method === "OPTIONS") return res.status(204).send("");
  if (req.method !== "GET") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  try {
    const snap = await db.collection("animation_marks").get();
    const marks = snap.docs
      .map((d) => d.data())
      .filter((d) => VALID_REVIEWERS.includes(d.reviewer))
      .map((d) => ({ reviewer: d.reviewer, headId: d.headId }));
    return res.status(200).json({ ok: true, marks });
  } catch (err) {
    console.error("getAnimationMarks error:", err);
    return res.status(500).json({ ok: false, error: "Server error. Please try again." });
  }
});
