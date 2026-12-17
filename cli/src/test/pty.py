"""Runs a program in a real pseudo-terminal, as a person's terminal would, and reports what it did.

Usage: python3 -I pty.py '<json>' with {argv, env, cwd, size: [cols, rows], steps}. Each step is one of
{"send": text}, {"wait": regex}, {"sleep": seconds}, {"signal": "TERM"}, {"resize": [cols, rows]}.
Prints JSON: the exit code, everything written to the terminal, and whether the terminal's
modes (echo, line editing) are the same after as before.

A shell runs the program, as a person's shell would, and reads the modes with stty before and
after: macOS takes a terminal away from everyone once its session leader exits.
"""
import fcntl, json, os, pty, re, select, signal, struct, sys, termios, time

spec = json.loads(sys.argv[1])
cols, rows = spec.get("size", [80, 24])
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
timed_out = None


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


for step in spec["steps"]:
    if "send" in step:
        try:
            os.write(master, step["send"].encode())
        except OSError:
            # macOS takes the terminal away once the program has exited.
            timed_out = "the program had exited before: " + step["send"]
            break
    elif "sleep" in step:
        end = time.time() + step["sleep"]
        while time.time() < end:
            pump(0.02)
    elif "wait" in step:
        pattern = re.compile(step["wait"])
        start = len(out) if step.get("new") else 0
        end = time.time() + step.get("timeout", 10)
        while not pattern.search(out[start:].decode("utf8", "replace")):
            if time.time() > end:
                timed_out = step["wait"]
                break
            pump(0.05)
        if timed_out:
            break
    elif "signal" in step:
        os.killpg(pid, getattr(signal, "SIG" + step["signal"]))
    elif "resize" in step:
        winsize(*step["resize"])
        os.kill(pid, signal.SIGWINCH)

end = time.time() + spec.get("exit_timeout", 10)
while status is None and time.time() < end:
    pump(0.05)
if status is None:
    os.kill(pid, signal.SIGKILL)
    os.waitpid(pid, 0)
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
result = {
    "code": int(code) if code is not None else None,
    "killed": status is None,
    "timed_out": timed_out,
    "modes_restored": marker("BEFORE") is not None and marker("BEFORE") == marker("AFTER"),
    "output": text[: text.rfind("__AFTER__")] if "__AFTER__" in text else text,
}
print(json.dumps(result))
