/**
 * A reader that stops early (`barwise diff a b | head`) closes the pipe
 * under stdout, and the next write fails. Node reports that as an `error`
 * event on the stream; with no listener it becomes an uncaught exception,
 * and the user sees a stack trace for what is the ordinary end of a
 * pipeline (barwise-y6d).
 *
 * The listener ends the process, as SIGPIPE ends a C tool, rather than
 * swallowing the error and letting the command run on: nobody can read
 * what it writes any more, and some commands (`import batch`,
 * `prompt eval`) spend model calls for as long as they run.
 * `process.exit()` with no argument ends with `process.exitCode`, so a
 * failure the command already reported still reaches `set -o pipefail`.
 * A run cut off before it set a code ends 0, not the 141 a shell reports
 * for a process SIGPIPE killed: `barwise diff a b | head` under pipefail
 * stays a success. Ending here stops in-flight async work, file writes included,
 * which is what the uncaught exception it replaces did too.
 *
 * EPIPE is the closed-pipe code on POSIX; libuv on Windows can report the
 * same event as EOF. Any other stream error is rethrown, so it stays the
 * uncaught exception it was before.
 */
const CLOSED_PIPE = new Set(["EPIPE", "EOF"]);

export function endOnClosedPipe(
  stream: NodeJS.EventEmitter,
  end: () => void = () => process.exit(),
): void {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code !== undefined && CLOSED_PIPE.has(err.code)) end();
    else throw err;
  });
}

/** Both output streams: `2>&1 | head` closes the pipe under stderr too. */
export function endOnClosedOutputPipes(): void {
  endOnClosedPipe(process.stdout);
  endOnClosedPipe(process.stderr);
}
