# Language guide

How GlideComp's words are written: labels, buttons, dialogs, status and
error messages, page copy, charts' captions and explanations. Spelling is
Australian English (`CLAUDE.md`, "Writing"). Which word a button uses (Save,
Create, Add, Done, Submit…) is in the
[interaction guide](interaction-guide.md), 5.6.

Write with the `obvious-adams` skill (`.claude/skills/obvious-adams/`): get
the facts first, decide what this reader needs, and say it in simple
statements of fact. This guide says who the reader is; the skill says how to
write for them.

## Know who is reading

Every screen has a reader and a job they came to do. Name both before you
write, and make the words serve that job. If a sentence does not help them do
it, cut it.

### Pilots

Pilots are usually in a hurry: on launch, in the car park, on a phone with
one bar of signal. Be terse.

- Lead with the answer: their rank, their points, whether the track was
  accepted.
- One short sentence beats two. A label beats a sentence.
- Say what to do next only when there is something to do.

### Organisers

Organisers want to be sure everything is set up correctly before pilots and
scores depend on it. Be factual and to the point.

- When something is off, warn: say what is wrong and what it affects (a
  track withheld from scoring, a setting that will move every score).
  Too few warnings is the worse failure here.
- State what a setting does and what changes if they change it, not how
  good it is.
- No flowery language, no reassurance, no exclamation marks.

### Everyone

- **Fast to read.** People in aviation want the information quickly, not
  text or charts to pore over. Put the fact first, the reason after it, the
  detail last or behind a popup.
- **Jobs to be done.** Check the words address every job the screen is for.
  A screen whose words answer a question nobody asked there, and miss the
  one they did, has failed.
- **A direction is a compass point, never degrees.** "11 kts from NW", not
  "from 319°": the rough direction is what a pilot uses. Write it with the
  engine's `compassPoint()`. Where the exact angle matters, draw it: an arrow
  turned to that angle. The size of an angle (a tilt, or how far a flight was
  off downwind) is still a number of degrees.
- **High-school statistics.** Assume the reader knows averages, percentages,
  medians and what a correlation is. Do not dumb things down. Do use simple
  words, and explain a concept the reader may not know (Spearman ρ, a
  percentile, leading points) in an information popup rather than in the
  body text.
- **Only facts that are confirmed.** State something as fact only after you
  have checked that it is true: in the code, the data or the rule it cites.
  Where there is uncertainty — an estimate, a model's prediction, a small
  sample, a guess at which pilot a track belongs to — say so in the words.

## Changing wording

You may change wording without asking first. Follow this guide, and:

- Read the whole block the change sits in, and its neighbours, so the new
  text does not repeat or contradict the line beside it.
- Keep a string in one place. Where copy is centralised (for example
  `src/react/comp/submit-strings.ts`), change it there; tests and e2e
  assertions import it rather than spelling it out again.
- List user-visible wording changes in the pull request, so the owner can
  review them there.
