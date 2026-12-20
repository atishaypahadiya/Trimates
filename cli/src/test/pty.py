"""Runs a program in a real pseudo-terminal, as a person's terminal would, and reports what it did.

Usage: python3 -I pty.py '<json>' with {argv, env, cwd, size: [cols, rows], steps, exit_timeout}. Each step is one of
{"send": text}, {"wait": regex}, {"shows": text}, {"ready": true}, {"sleep": seconds}, {"signal": "TERM"},
{"resize": [cols, rows]}. A wait, shows or ready step takes an optional "timeout" in seconds.
Prints JSON: the exit code, everything written to the terminal, where in it each key was sent, whether the
terminal's modes (echo, line editing) are the same after as before, and, if a step or the exit did not come
in time, what and why.

A shell runs the program, as a person's shell would, and reads the modes with stty before and
after: macOS takes a terminal away from everyone once its session leader exits.
"""
import fcntl, json, os, pty, re, select, signal, struct, sys, termios, time

spec = json.loads(sys.argv[1])
cols, rows = spec.get("size", [80, 24])
EXIT_TIMEOUT = spec.get("exit_timeout", 30)
STEP_TIMEOUT = 10
master, slave = pty.openpty()


def winsize(c, r):
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", r, c, 0, 0))


winsize(cols, rows)
# A trap with a command is reset for the program, which still gets the signal; the shell lives on to report.
WRAP = 'trap "true" TERM HUP; printf "\\n__BEFORE__%s\\n" "$(stty -g)"; "$@"; c=$?; printf "\\n__AFTER__%s\\n__CODE__%s\\n" "$(stty -g)" "$c"'
pid = os.fork()
if pid == 0:
    os.setsid()
    fcntl.ioctl(slave, termios.TIOCSCTTY, 0)
    for fd in (0, 1, 2):
        os.dup2(slave, fd)
    os.close(master)
    os.close(slave)
    os.chdir(spec["cwd"])
    os.execve("/bin/sh", ["/bin/sh", "-c", WRAP, "sh", *spec["argv"]], spec["env"])

out = bytearray()
status = None
failed = None
killed = False
gone = False
# Where the output stood when the last key was sent: a shows step looks only at what came after.
sent_at = 0
keys = []


def pump(timeout):
    global status
    ready, _, _ = select.select([master], [], [], timeout)
    if ready:
        try:
            data = os.read(master, 65536)
            if data:
                out.extend(data)
        except OSError:
            pass
    if status is None:
        done, st = os.waitpid(pid, os.WNOHANG)
        if done:
            status = st


def drain():
    while True:
        ready, _, _ = select.select([master], [], [], 0)
        if not ready:
            return
        try:
            data = os.read(master, 65536)
        except OSError:
            return
        if not data:
            return
        out.extend(data)


def plain(text):
    return re.sub(r"\x1b\[[0-9;?<>]*[A-Za-z]|\x1b\][^\x07]*\x07", "", text)


def box_ready():
    # Ink turns bracketed paste on from the input box's paste hook, right after that hook turned raw mode on and
    # began reading keys. A key sent before then waits unread until the next one comes, and both land at once.
    text = out.decode("utf8", "replace")
    return text.rfind("\x1b[?2004h") > text.rfind("\x1b[?2004l")


def stop():
    """Kills the program and all it started: setsid made the shell the leader of their process group."""
    global killed, status
    if status is not None:
        return
    killed = True
    try:
        os.killpg(pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    _, status = os.waitpid(pid, 0)


def wait_for(check, timeout, what):
    global failed
    end = time.monotonic() + timeout
    while not check():
        if time.monotonic() > end:
            failed = what
            return
        pump(0.05)


def report():
    for _ in range(20):
        ready, _, _ = select.select([master], [], [], 0.02)
        if not ready:
            break
        try:
            data = os.read(master, 65536)
        except OSError:
            break
        if not data:
            break
        out.extend(data)
    text = out.decode("utf8", "replace")

    def marker(name):
        m = re.search("__" + name + "__(\\S*)", text)
        return m.group(1) if m else None

    code = marker("CODE")
    print(json.dumps({
        "code": int(code) if code is not None else None,
        "killed": killed,
        "failed": failed,
        "keys": [{"at": len(out[:at].decode("utf8", "replace")), "send": sent} for at, sent in keys],
        "modes_restored": marker("BEFORE") is not None and marker("BEFORE") == marker("AFTER"),
        "output": text[: text.rfind("__AFTER__")] if "__AFTER__" in text else text,
    }))


def stopped(signum, _frame):
    # The test's own time ran out first: leave nothing running, and still say how far it got.
    global failed
    failed = failed or "the driver was stopped by signal %d" % signum
    stop()
    report()
    sys.exit(1)


signal.signal(signal.SIGTERM, stopped)

for step in spec["steps"]:
    timeout = step.get("timeout", STEP_TIMEOUT)
    if "send" in step:
        drain()
        sent_at = len(out)
        keys.append((sent_at, step["send"]))
        try:
            os.write(master, step["send"].encode())
        except OSError:
            # macOS takes the terminal away once the program has exited.
            failed = "the program had exited before %r could be sent" % step["send"]
            gone = True
    elif "sleep" in step:
        end = time.monotonic() + step["sleep"]
        while time.monotonic() < end:
            pump(0.02)
    elif "wait" in step:
        pattern = re.compile(step["wait"])
        start = len(out) if step.get("new") else 0
        wait_for(lambda: pattern.search(out[start:].decode("utf8", "replace")), timeout, "no /%s/ within %ss" % (step["wait"], timeout))
    elif "shows" in step:
        wait_for(lambda: step["shows"] in plain(out[sent_at:].decode("utf8", "replace")), timeout, "%r not on the screen within %ss of the last key" % (step["shows"], timeout))
    elif "ready" in step:
        wait_for(box_ready, timeout, "the input box was not reading keys within %ss" % timeout)
    elif "signal" in step:
        os.killpg(pid, getattr(signal, "SIG" + step["signal"]))
    elif "resize" in step:
        winsize(*step["resize"])
        os.kill(pid, signal.SIGWINCH)
    if failed:
        break

if failed and not gone:
    # Nothing that follows the step can still come; waiting out the exit budget would only hide the cause.
    stop()
else:
    end = time.monotonic() + EXIT_TIMEOUT
    while status is None and time.monotonic() < end:
        pump(0.05)
    if status is None:
        failed = failed or "the program did not exit within %ss" % EXIT_TIMEOUT
        stop()
report()
