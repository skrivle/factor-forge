# SRS-Only Slimme Oefening – Design

## Goal

- **Slimme Oefening = SRS only.** One system: “what’s due for review?” No separate “weak questions” pool or merge.
- **Drop** the current weak-questions-based practice content. Keep `question_stats` for analytics and for **migrating existing data into SRS**.
- **Keep games unchanged.** They only feed SRS (and still write to `question_stats`).
- **Gentle “learning first” hint** when there are items due (e.g. on home and after game over).

---

## 1. Why SRS-Only (No Combined System)

- **One mental model:** “What’s due today?” instead of merging “due” and “weak.”
- **Weak is already in SRS:** Wrong answer → short interval (due again soon). Correct → longer interval. Things you get wrong become “frequently due” until they’re right.
- **Less code:** One question source, one algorithm. No merging, no weighting by accuracy for practice content.
- **Research:** Spacing beats massed practice on errors for long-term retention.

**We drop:**

- Using `getUserWeakQuestions` as the driver for practice content.
- The “need 5 weak questions” gate for opening Slimme Oefening.
- Any merge of “due” + “weak” in `generateAdaptiveQuestions`.

**We keep:**

- `question_stats`: analytics, streaks, and **one-time migration** into SRS (see below).
- Optionally: weak-questions query for **display only** (e.g. stats page / parent dashboard “weak areas”), but not for choosing practice questions.

---

## 1.1 Evidence alignment (Ebbinghaus, Roediger & Karpicke, kid-specific advice)

| Evidence / recommendation | In the app |
|---------------------------|------------|
| **Forgetting curve** – SRS interrupts decay by reviewing at the right time | ✅ Intervals 1→2→3→4→7→14→30 days; correct → longer, wrong → reset. |
| **“Buffer” / Learning vs Review** – Don’t start long intervals until the fact is learned | ✅ **Learning buffer:** at the 1-day step we require **2 correct** before advancing to 2 days. So the SRS “timer” only moves into longer intervals after a short learning phase. |
| **Immediate feedback when wrong** – Show correct answer so they don’t practice mistakes | ✅ Practice UI shows “Correct antwoord: X” immediately on wrong answer. |
| **Interleaving** – Mix tables (don’t block by table) | ✅ Due list is all facts due today from any table; session is shuffled. |
| **First interval ~24h, then 3d, then 1w; wrong → reset** | ✅ Ladder is 1→2→3→4→7→14→30; wrong → interval 1, next review tomorrow. |

---

## 2. Data Model: SRS Table

One row per (user, fact). Fact = (num1, num2, operation).

```sql
CREATE TABLE spaced_repetition_schedule (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  num1 INT NOT NULL,
  num2 INT NOT NULL,
  operation VARCHAR(20) NOT NULL,
  interval_days INT DEFAULT 1,
  easiness_factor FLOAT DEFAULT 2.5,
  next_review_date DATE NOT NULL,
  repetitions INT DEFAULT 0,
  created_at TIMESTAMP DEFAULT NOW(),
  updated_at TIMESTAMP DEFAULT NOW(),
  UNIQUE(user_id, num1, num2, operation)
);

CREATE INDEX idx_srs_user_next ON spaced_repetition_schedule(user_id, next_review_date);
```

- **interval_days**: e.g. 1, 3, 7, 14, 30.
- **next_review_date**: when this fact is next due.
- **repetitions**: successful reviews in a row (for interval steps).
- **easiness_factor**: optional (SM-2); can start with fixed steps.

**When to create/update:**

- After **every** answer (game or practice): upsert one row per (user, num1, num2, operation).
  - **Correct** → increase interval (e.g. 1 → 3 → 7 → 14 → 30), set `next_review_date = today + interval_days`.
  - **Incorrect** → reset to interval 1, `next_review_date = tomorrow`, optionally reset `repetitions`.

Same events that write to `question_stats` also drive SRS.

---

## 3. Slimme Oefening: 100% SRS

- **Content:** “Due today” (and overdue): `next_review_date <= today`. When fewer than 10 facts are due today, the session is padded with facts due within the next 2 days so sessions are never frustratingly short.
- **Session:** Up to 50 questions from due facts (cap: `SRS_SESSION_MAX = 50`). Each due fact appears exactly once per session.
- **Gate:** No “5 weak questions” requirement. Logic:
  - If **session has facts** → show “Start Oefensessie”.
  - If **session is empty** → show: “Geen sommen vandaag – speel een spelletje om je oefenlijst op te bouwen!” with CTA to game.
- **Learning needed:** `learningNeeded = dueCount > 0`. Hint on home and after game when `dueCount > 0` (no weak-count condition needed).

---

## 4. Bootstrap: group tables → SRS

**Goal:** Every user has a full SRS queue from day one, independent of how many games they’ve played.

**Mechanism (`bootstrapSrsForUser`):** Called on every visit to the practice page (idempotent via `ON CONFLICT DO NOTHING`).

1. Generate every multiplication and division fact for the user’s group `supported_tables` (multipliers 1–10 × each table).
2. Find which facts don’t yet have a row in `spaced_repetition_schedule` for this user.
3. Shuffle the missing facts and assign `next_review_date` in batches of 10/day starting from today, so the first session isn’t overwhelming.
4. Bulk-insert via `jsonb_array_elements` with `ON CONFLICT DO NOTHING` — existing SRS rows are never touched.

**Historical note:** An earlier approach (`drizzle/0008_backfill_srs_from_question_stats.sql`) backfilled SRS from `question_stats` for users who existed before SRS was introduced. The bootstrap replaces the need for any ongoing migration — new users are seeded automatically.

---

## 5. “Learning Needed” and Hints

- **Definition:** `learningNeeded = (dueCount > 0)`.
- **API:** e.g. `GET /api/learning/status` → `{ learningNeeded, dueCount }`. (We can keep `weakCount` in the response for stats/dashboard only.)
- **Home:** If `learningNeeded`, show: *“Je hebt X sommen om te oefenen vandaag – oefen eerst even, dan wordt je volgende spel nóg leuker! 🎯”* and highlight Slimme Oefening. No hard block.
- **Game over:** If `learningNeeded`, show: *“Wil je deze sommen nog even oefenen? Slimme Oefening 🎯”* + button, alongside “Speel opnieuw” / “Terug naar Home.”

---

## 6. Implementation Status

All steps completed ✅

1. ✅ **Database:** `spaced_repetition_schedule` table + index.
2. ✅ **SRS core:** `updateSrsOnAnswer`, `getDueFacts` (with optional lookahead), `getDueCount`.
3. ✅ **Wire into saves:** Game and practice saves both call `updateSrsOnAnswer` per question.
4. ✅ **Bootstrap:** `bootstrapSrsForUser` seeds all group-table facts on practice page load (replaced one-time `question_stats` migration for ongoing use).
5. ✅ **Practice API:** `GET /api/practice/weak-questions` returns `{ dueQuestions, dueCount, hasEnoughData }`. Runs bootstrap, pads thin sessions with lookahead.
6. ✅ **Practice page + engine:** `generateQuestionsFromDueFacts` builds session from due facts (cap 50); gate shows “Geen sommen vandaag” only when session is truly empty.
7. ✅ **Learning status API:** `GET /api/learning/status` → `{ dueCount, learningNeeded }`.
8. ✅ **UI:** Home and game-over hints when `learningNeeded`.

---

## 7. Success Criteria

- Slimme Oefening uses **only** SRS “due today” for content.
- No merge with weak-questions for practice; weak-questions can remain for analytics/dashboard only.
- Existing users get SRS seeded from `question_stats` so they have a due list from day one.
- Games unchanged; learning hint appears when `dueCount > 0`.

---

## 8. Cleanup (previous adaptive learning system)

**Database:** No removal needed.

- **`question_stats`** – Kept for history/analytics; no longer used for weak-areas display (weak now comes from SRS).
- **Weak from SRS:** `getWeakFactsFromSrs(userId)` returns facts with `interval_days <= 4`; used by the API and WeakAreasChart (single source).

**Code removed:**

- **`generateAdaptiveQuestions()`** and **`WeakQuestionData`** in `lib/game/engine.ts` – Removed. Practice content is now built only from due facts via `generateQuestionsFromDueFacts()`.

**Also removed (single source for weak):**

- **`getUserWeakQuestions()`** and **`WeakQuestion`** – Replaced by **`getWeakFactsFromSrs()`**; WeakAreasChart now shows strength from SRS interval.

---

## 9. Optional Later

- “Facts mastered” badge (e.g. facts with interval ≥ 30 days).
- Parent dashboard: due count, SRS mastery per child.
