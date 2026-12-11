#!/usr/bin/env python3
"""Claude Code hook: records each session's live state for the local panel.

Registered for SessionStart, UserPromptSubmit, PreToolUse, PostToolUse,
Notification, Stop and SessionEnd. Writes one JSON file per session in
~/.cache/claude-panel/sessions/. Never blocks Claude: always exits 0, no stdout.
"""
import json, os, subprocess, sys, time

STATE_DIR = os.path.expanduser("~/.cache/claude-panel/sessions")


def git(cwd, *args):
    try:
        return subprocess.run(["git", "-C", cwd, *args], capture_output=True,
                              text=True, timeout=2).stdout.strip()
    except Exception:
        return ""


def claude_pid():
    """Walk up the process tree to the claude process running this hook."""
    pid = os.getppid()
    for _ in range(8):
        try:
            with open(f"/proc/{pid}/comm") as f:
                comm = f.read().strip()
            with open(f"/proc/{pid}/cmdline", "rb") as f:
                argv0 = f.read().split(b"\0")[0].decode(errors="ignore")
            if comm == "claude" or os.path.basename(argv0) == "claude":
                return pid
            with open(f"/proc/{pid}/stat") as f:
                pid = int(f.read().rsplit(")", 1)[1].split()[1])
            if pid <= 1:
                return None
        except Exception:
            return None
    return None


def last_assistant_text(path):
    """Last text Claude wrote, from the tail of the transcript JSONL."""
    try:
        with open(path, "rb") as f:
            f.seek(0, 2)
            f.seek(max(0, f.tell() - 300_000))
            lines = f.read().decode(errors="ignore").splitlines()
        for line in reversed(lines):
            try:
                entry = json.loads(line)
            except Exception:
                continue
            if entry.get("type") != "assistant":
                continue
            content = (entry.get("message") or {}).get("content") or []
            texts = [c.get("text", "") for c in content
                     if isinstance(c, dict) and c.get("type") == "text"]
            text = "\n".join(t for t in texts if t.strip())
            if text:
                return text
    except Exception:
        pass
    return ""


def describe_tool(name, inp):
    inp = inp or {}
    fname = os.path.basename(inp.get("file_path") or inp.get("notebook_path") or "")
    if name in ("Edit", "Write", "MultiEdit", "NotebookEdit"):
        return f"Editando {fname}" if fname else "Editando archivos"
    if name == "Read":
        return f"Leyendo {fname}" if fname else "Leyendo archivos"
    if name == "Bash":
        what = inp.get("description") or inp.get("command") or ""
        return f"Ejecutando: {what[:80]}"
    if name in ("Grep", "Glob"):
        return "Buscando en el código"
    if name in ("WebFetch", "WebSearch"):
        return "Buscando en internet"
    if name in ("Agent", "Task"):
        return "Lanzando un ayudante (subagente)"
    if name.startswith("mcp__"):
        return "Usando " + name.split("__")[1].replace("_", " ")
    return f"Usando {name}"


def main():
    try:
        data = json.load(sys.stdin)
    except Exception:
        return
    sid = data.get("session_id")
    if not sid:
        return
    event = data.get("hook_event_name", "")
    os.makedirs(STATE_DIR, exist_ok=True)
    path = os.path.join(STATE_DIR, f"{sid}.json")

    if event == "SessionEnd":
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
        return

    rec = {}
    try:
        with open(path) as f:
            rec = json.load(f)
    except Exception:
        pass

    cwd = data.get("cwd") or rec.get("cwd") or os.getcwd()
    top = git(cwd, "rev-parse", "--show-toplevel") or cwd
    now = time.time()
    rec.update(session_id=sid, cwd=cwd, project=os.path.basename(top),
               project_dir=top, branch=git(cwd, "branch", "--show-current"),
               updated_at=now)
    rec.setdefault("started_at", now)
    pid = claude_pid()
    if pid:
        rec["pid"] = pid

    if event == "SessionStart":
        rec.update(state="ready", detail="Sesión abierta, esperando tu primera orden")
    elif event == "UserPromptSubmit":
        rec.update(state="working", detail="Pensando…",
                   prompt=(data.get("prompt") or "")[:400], question="")
    elif event == "PreToolUse":
        rec.update(state="working",
                   detail=describe_tool(data.get("tool_name", ""), data.get("tool_input")),
                   question="")
    elif event == "PostToolUse":
        if rec.get("state") == "asking":
            rec.update(state="working", question="")
    elif event == "Notification":
        kind = data.get("notification_type") or ""
        msg = data.get("message") or ""
        if kind == "idle_prompt" or "waiting for your input" in msg.lower():
            if rec.get("state") != "done":
                rec.update(state="done", detail="Esperando tu siguiente orden")
        else:
            rec.update(state="asking", question=msg or "Claude necesita tu respuesta")
    elif event == "Stop":
        text = data.get("last_assistant_message") or last_assistant_text(
            data.get("transcript_path", ""))
        rec.update(state="done", detail="Ha terminado, esperando tu siguiente orden",
                   last_message=text[-1500:], question="")

    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(rec, f, ensure_ascii=False)
    os.replace(tmp, path)


if __name__ == "__main__":
    try:
        main()
    except Exception:
        pass
    sys.exit(0)
