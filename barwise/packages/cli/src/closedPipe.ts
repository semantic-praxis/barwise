/**
 * A reader that stops early (`barwise diff a b | head`) closes the pipe
 * under stdout, and the next write fails with EPIPE. Node reports that
 * as an `error` event on the stream; with no listener it becomes an
 * uncaught exception, and the user sees a stack trace for what is the
 * ordinary end of a pipeline (barwise-y6d).
 *
 * The listener swallows EPIPE and nothing else. It does not exit: the
 * command finishes, and the process ends with the exit code the command
 * set, so `set -o pipefail` still sees a failure the command reported.
 * Writes after the first EPIPE go to a destroyed stream, which drops
 * them without a second event. Any other stream error is rethrown, so it
 * stays the uncaught exception it was before.
 */
export function ignoreClosedPipe(stream: NodeJS.EventEmitter): void {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") return;
    throw err;
  });
}

/** Both output streams: `2>&1 | head` closes the pipe under stderr too. */
export function ignoreClosedOutputPipes(): void {
  ignoreClosedPipe(process.stdout);
  ignoreClosedPipe(process.stderr);
}
