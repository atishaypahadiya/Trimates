# Rehearse: finding where an app breaks under load

Rehearse starts an app, raises the load until it bends, names what ran out and the line behind it, applies the known fix and runs again. The load harness compares two twins; Rehearse takes one app and finds its wall.

## What it may touch

- **Load.** Only a process this run started, on 127.0.0.1, at the port that process reported itself. No flag or setting widens this.
- **The outside.** Every HTTP call the app makes goes to a stand-in on 127.0.0.1. Any other connection stops the run, which names the call.
- **Addons and other programs.** bcrypt, sharp or a database engine cannot be watched from inside the app. They run only behind a second fence, which the system holds: the sandbox on macOS, or a VM without a way out. Before every run a program started by a program tries an address outside and must be refused, not merely unanswered. If it is not, they stop the run as well. What ran beside the app is named in the result.
- **The database.** PostgreSQL 17.11, made for the run on 127.0.0.1 with a password of its own, and removed at the end.
- **Which apps.** Erlang's own test apps, for now.

## The run

1. **Start.** Make the database, fill it from the app's seed, start the stand-in, start the app. Everything is stopped in reverse order, also after a crash or Ctrl-C.
2. **Climb.** An open model: requests arrive at a fixed rate whatever the app does. The rate doubles, up to 1,600 a second, until p95 passes 500 ms or errors pass 1%, then the gap is halved until the wall is known to about a tenth. Then the load drops to half the last good rate, to see whether the app recovers.
3. **Blame.** Each step records event loop use, pool waits and holds, time in each query, heap and collections. The step that broke is compared with the last good one. One resource must stand out; otherwise the answer is "could not tell". What fills the heap is noted while it fills, since a process that has died of it answers nothing.
4. **Fix and compare.** Where Erlang has a fix of its own for the line, it is applied to a copy and the same climb runs again. Where the database is the wall and its own plan reads a large table from end to end, the index it lacks is written from the plan. The output says that this index was measured and not found in the code. Two that fit are named and neither is applied. A climb knows its wall only to within a step, so a fix counts as better only where the two ranges do not touch.

## What ran out, and whose line it is

| Resource | It ran out when | The line |
|---|---|---|
| Event loop | the main thread is busy nearly all the time | the call in the app's code that most of a CPU profile stands in |
| Pool | requests wait for a connection while those held do nothing, or the pool is smaller than usual and the same rate holds with four times as many | the code that holds connections longest while not querying, or the pool itself where they are only few |
| Database | queries slow down with the load, or keep a pool of the usual size full | the query call with the most time |
| Memory | the heap grows with every request and collections take over, or the process dies of it | the allocation in the app's code that is kept |

Whether or not there was a wall, the output tells how many rows the busiest query's tables had: a query that is fast on a small seed says nothing of the table it will meet. "No wall up to" a rate means no more than that.

A line is named only where one stands clearly before the next. The line is never guessed from what the code looks like.

## How it is judged

Test apps with one planted wall each, two or more for each resource, and clean twins. The answers are written before the first run by somebody who does not work on Rehearse. Counted: the right resource, the right line, and how far three runs lie apart. A clean twin that is given a wall is a failure.

A number holds for the machine and the moment it was measured on, and every report says so. Numbers for a verdict come from a quiet machine; busy ones are marked.

## Later

A static finding whose line stays quiet under load was wrong. For that, each step keeps its evidence by file and line.
