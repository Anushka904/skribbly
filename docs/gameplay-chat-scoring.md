# Gameplay chat, guessing, scoring and hints

## Chat

Each active game keeps an in-memory transcript capped at 50 messages. Messages are limited to 200 Unicode code points and are trimmed, whitespace-normalized and stripped of control characters. React renders plain text; no user-provided HTML is interpreted.

A per-player token bucket allows a burst of six submissions and refills one token every 1.5 seconds. The same limit protects ordinary chat, guesses and close-guess feedback. History is restored for a reconnecting game member.

System events and correct guesses use safe transcript entries. A correct submission is never appended verbatim; only a public notification such as "GuesserOne guessed the word!" is stored.

## Guess classification

During DRAWING, non-drawer chat submissions are normalized and compared with the secret word held only by GameSessionManager. Normalization applies NFKC, trims and collapses whitespace, and uses language-aware lowercasing. Latin diacritics are folded; Hindi/Indic combining marks are preserved.

A correct guess is accepted once per eligible non-drawer. An exact answer from the drawer or a player who already guessed is not broadcast. A complete answer embedded in an ordinary chat sentence is also suppressed with private feedback, so chat cannot be used to leak the answer before round results. Incorrect guesses that do not contain the answer appear as normal chat. Close guesses use optimal-string-alignment Damerau–Levenshtein distance so an adjacent transposition (for example, "butterfyl") can count as one typo. Close matches require at least five letters, a bounded length difference, and a conservative edit-distance threshold; feedback is private to the sender.

Chat can continue during WORD_SELECTION and ROUND_RESULTS, but guess classification and scoring occur only during DRAWING. A submission arriving at or after the server deadline first closes the drawing phase and cannot score.

## Scoring

All awards are calculated and applied on the server:

- Guesser: 100 + round(900 × remainingMs / drawingDurationMs), clamped to 100–1,000.
- Drawer: 100 points for each newly accepted correct guess.
- No deduction for an incorrect guess.
- Each eligible player receives at most one guess award per turn.

remainingMs comes from the server's absolute drawing deadline and injected clock, never from the browser. Scores update the existing GameState scores; guessedPlayerIds tracks turn eligibility. A shared-rank leaderboard sorts by score descending, with join order as a stable display tie-break.

## Hints and game modes

The configured room hints value controls how many letters are revealed. In a Normal turn, hint tasks are scheduled at fractions (i + 1) / (hintCount + 1) of the drawing duration. Only hidden letter/number grapheme positions are eligible; whitespace and punctuation remain visible.

Hidden turns do not reveal letters. Combination turns use the already-resolved GameState turnMode policy; this implementation does not compute a second policy. Hints use the existing server scheduler and never modify the drawing deadline. They stop when the turn ends or the game finishes.

## Word privacy

During WORD_SELECTION and DRAWING, the selected word stays in the server's GameSession. The public GameSnapshot contains only a masked representation and word length. Chat messages, history, correct-guess notifications, leaderboard entries, hint events and errors never contain the answer.

The explicit game:round:summary event may include the correct word only after the server transitions to ROUND_RESULTS. It also carries the completion reason, guessed players, per-turn score deltas and final scores. The server retains the latest summary for the active game and re-sends it to a reconnecting member or an authorized state refresh only while the game is in ROUND_RESULTS or GAME_OVER.
