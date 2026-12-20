// A child process whose output is piped is done on 'close', not on 'exit':
// 'exit' fires when the process ends, while output it or a process it started
// wrote can still be arriving on the pipes. Resolves with the exit code, null
// when a signal ended it.
export const closed = (child) => new Promise((ok) => child.on('close', (code) => ok(code)));
