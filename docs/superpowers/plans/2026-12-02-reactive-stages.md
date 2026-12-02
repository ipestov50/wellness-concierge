# Reactive Stages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** Call notes become one-tap draft answers inside each Stage (local instantly, Gemini on top), and the Stage card adapts (done questions fold, stale Deep-Dive is flagged).

**Architecture:** New pure module `js/stage-drafts.js` (no DOM) finds, per question, the chips the notes point to plus the quoting sentence. `wellness.js` renders drafts in the active Stage card and merges Gemini drafts returned by the existing `signalsOnly` call in `api/_discovery.js`.

**Tech Stack:** vanilla ES modules, Node assert tests, Gemini JSON schema via `askFast`.

**Spec:** `docs/superpowers/specs/2026-12-02-reactive-stages-design.md`

## Global Constraints
- No new `api/*.js` file (Vercel 12-function limit); no npm packages.
- A draft never counts as an answer until tapped; allergies never auto-enter the stop-list.
- AI never overrides a confirmed answer; AI chips must be one of the question's own chips.
- UI copy in English (cockpit language); comments may be Russian/English.

## Review Focus
- Notes in Russian ("любит тихие места") → draft on "Intimate hidden gem" with the Russian quote.
- Exclusive chip in a draft ("Pure rest — skip sightseeing") together with others → only the exclusive chip is applied.
- Dismissed draft chip must not come back after the next keystroke or a Gemini reply.
- Gemini returns an unknown id or a chip not in the list → dropped.
- Done question the concierge is still multi-selecting must not fold under the cursor.

---

### Task 1: `js/stage-drafts.js` + tests
**Files:** Create `js/stage-drafts.js`, `scripts/test-stage-drafts.mjs`; Modify `package.json` (test script), `js/wellness.js` (import `HINTS` from the module instead of the local const).
**Produces:**
- `HINTS: [RegExp, RegExp][]` (moved verbatim from wellness.js)
- `localDrafts(questions: {id, chips, sel?, done?}[], notes: string, dismissed: Set<string>) -> Map<id, {chips: string[], quote: string, src: 'local'}>` — sentence-level match via `chipKeys(chip) ∩ buildMap({text: sentence})` keys or a `HINTS` pair; ≤3 chips, skips done questions, selected chips and `${id}|${chip}` in dismissed; quote = first matching sentence trimmed to 90 chars.
- `mergeDrafts(local: Map, ai: {id, chips, quote}[], questions, dismissed) -> Map` — local first; AI adds only valid, undismissed, unselected chips; `src: 'ai'` when local had none.
- `applyDraft(sel: string[], chips: string[], exclusive: RegExp) -> string[]` — union; any exclusive chip wins alone.
- [ ] Tests: RU/EN quiet → "Intimate hidden gem" with quote; dismissed chip absent; done question absent; AI unknown id/chip dropped; applyDraft exclusive wins. Run `node scripts/test-stage-drafts.mjs` → FAIL, implement, → PASS; `npm test` exit 0.

### Task 2: Drafts in the Stage card
**Files:** Modify `js/wellness.js` (subq, activeCard, click handler, buildProps, snapshot/restore), `css/styles.css`.
- `drafts(k)` = `mergeDrafts(localDrafts(qs, notes+goal, S.drNo), S.drAI, qs, S.drNo)`; memo by notes+answers.
- subq: draft chips get `hint`; under chips `.wl-drf` row: “✦ From notes: “quote”” + `[data-drf-ok=id]` ✓ Use + `[data-drf-no=id]` ×.
- Stage header: `[data-drf-stage=k]` “✓ Confirm N from notes” when N ≥ 1.
- buildProps: drop chip proposals (Stage card owns them); keep allergy + chauffeur.
- `S.drNo` persisted in the draft snapshot.
- [ ] `node --check`, `npm test`.

### Task 3: Gemini `stageDrafts`
**Files:** Modify `api/_discovery.js` (signalsOnly: accept `questions` ≤15 × chips ≤8; SIG_SCHEMA gets `stageDrafts`; server filters ids/chips), `js/wellness.js` loadSignals (send open questions, store `S.drAI`, repaint).
- [ ] `node --check api/_discovery.js`, `npm test`.

### Task 4: Adaptive card
**Files:** `js/wellness.js`, `css/styles.css`.
- Done questions fold to one line (`[data-sq-open]` expands) except `S.lastQ` (last touched) and ids in `S.open`.
- Q3 stores `basis` = Q1|Q2 answers at fetch; when it differs and Q3 is unanswered → “Answers above changed · ↻ for a fresh deep-dive”.
- [ ] `node --check`, `npm test`, ux-critic + build-security-guard, commit, push, wait for prod.
