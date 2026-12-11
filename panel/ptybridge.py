#!/usr/bin/env python3
"""Run a shell in a pseudo-terminal for the panel's web terminal.

stdin  -> keystrokes for the shell
stdout <- what the shell writes
fd 3   -> control lines: "<rows> <cols>\n" resizes the terminal
Exits when the shell exits or stdin closes.
"""
import fcntl, os, pty, select, signal, struct, sys, termios

shell = os.environ.get("SHELL") or "/bin/bash"
pid, master = pty.fork()
if pid == 0:
    os.environ["TERM"] = "xterm-256color"
    os.execvp(shell, [shell, "-l"])

def resize(rows, cols):
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    os.kill(pid, signal.SIGWINCH)

resize(30, 100)
ctl = 3 if os.path.exists("/proc/self/fd/3") else None
fds = [master, 0] + ([ctl] if ctl is not None else [])
buf = b""
try:
    while True:
        r, _, _ = select.select(fds, [], [])
        if master in r:
            try:
                data = os.read(master, 65536)
            except OSError:
                break
            if not data:
                break
            os.write(1, data)
        if 0 in r:
            data = os.read(0, 65536)
            if not data:
                break
            os.write(master, data)
        if ctl is not None and ctl in r:
            data = os.read(ctl, 1024)
            if not data:
                fds.remove(ctl); ctl = None; continue
            buf += data
            while b"\n" in buf:
                line, buf = buf.split(b"\n", 1)
                try:
                    rows, cols = (int(x) for x in line.split())
                    if 0 < rows < 1000 and 0 < cols < 1000:
                        resize(rows, cols)
                except ValueError:
                    pass
finally:
    try:
        os.kill(pid, signal.SIGHUP)
    except ProcessLookupError:
        pass
