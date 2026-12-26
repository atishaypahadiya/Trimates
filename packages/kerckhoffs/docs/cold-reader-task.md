# Cold-reader task card

This card tests one thing: whether a developer who has never seen Kerckhoffs can get from the README to a real finding on a project, unaided. Run it with one reader at a time. It has not been run yet.

## Before the session

- Pick a reader who writes JavaScript or TypeScript web apps and has never seen Kerckhoffs, its repository or its documentation.
- The reader brings a project of their own, built with Express or the Next.js App Router, on Supabase or Firebase where possible. If they have none, give them a copy of a project they have the right to scan, and write down which one.
- The reader's machine has Node.js 22 or later, Git and a terminal, and nothing from this repository on it.
- The observer has this card, a timer and a place to write. The observer does not help, answer questions or point at the screen. If the reader asks, the answer is: "Do what you would do if I were not here."

## The task, read aloud to the reader

"Install Kerckhoffs and get a finding on your project. Start from the README at the link I give you. Say aloud what you are looking for and what you expect to happen. Tell me when you think you have a finding."

Give the link to the README and start the timer.

## What to record

- The time at which the reader runs the first command.
- The time at which the reader has Kerckhoffs installed: `--version` prints `kerckhoffs 0.8.0`.
- The time at which the reader says they have a finding, and which finding it is: its check, severity, file and line.
- Whether that finding is real: the observer and the reader read the file at that line together after the session, and write down whether the defect is there.
- The total time, and whether the reader gave up. Stop at 30 minutes and record it as not finished.

## Where they got stuck

Write one line for each moment the reader stopped for more than 30 seconds, went back, reread a section, left the README and the tutorial for another page, or said they were unsure. For each one, write the time, what they were trying to do, the page and section they were in, and what they did next.

| Time | Trying to | Section | What they did next |
|---|---|---|---|
| | | | |

## After the session

Ask the reader these questions and write their answers in their words:

- What did you expect the command to do before you ran it?
- What does the exit code you got mean?
- Was there anything you wanted to know that the page did not say?
- Would you run this on your project again? Why or why not?

The result is passed when the reader reaches a real finding unaided within 30 minutes. Every row under "Where they got stuck" becomes a change to the README or the tutorial, or a reason recorded for not making one.
