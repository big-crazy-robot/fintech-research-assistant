"""Export this project's Claude Code sessions to readable Markdown in ai-log/.

Claude Code keeps every session as a JSONL transcript under ~/.claude/projects/<project-slug>/.
This script writes one Markdown file per session: the developer's messages, the assistant's
replies and reasoning, every tool call and its result (long results are cut, and say so).
Harness records that are not conversation (attachments, hook output, request metadata) are left out.

Before writing, personal data is replaced:
- e-mail addresses and the Windows user folder, by pattern;
- every term listed in scripts/redact.local.txt (one per line; git-ignored, so the list of things
  to hide is never published itself).

Run:  python scripts/export_ai_log.py     (standard library only)
"""

import json
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
OUT_DIR = REPO / "ai-log"
REDACT_FILE = Path(__file__).with_name("redact.local.txt")
MAX_RESULT_CHARS = 3000

# Any address except the two documentation domains, exactly those (not "example.com.other.org").
EMAIL = re.compile(
    r"[A-Za-z0-9._%+-]+@(?!(?:example|anthropic)\.com(?![.\w-]))[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[a-z]{2,}",
    re.IGNORECASE,
)
# The user folder, with either slash and with the doubled backslashes of JSON: C:\Users\name, /c/Users/name.
USER_DIR = re.compile(r"(?i)\b([a-z]:[\\/]+Users[\\/]+)[^\\/\s\"']+")
HOME_DIR = re.compile(r"(?i)(/c)?/Users/[^/\\\s\"']+")


def transcripts_dir() -> Path:
    slug = re.sub(r"[^A-Za-z0-9]", "-", str(REPO))
    return Path.home() / ".claude" / "projects" / slug


def load_terms() -> list[str]:
    if not REDACT_FILE.exists():
        return []
    terms = [line.strip() for line in REDACT_FILE.read_text(encoding="utf-8").splitlines()]
    return sorted((term for term in terms if term and not term.startswith("#")), key=len, reverse=True)


def redact(text: str, terms: list[str]) -> str:
    text = EMAIL.sub("[email]", text)
    text = USER_DIR.sub(r"\1[user]", text)
    text = HOME_DIR.sub("/Users/[user]", text)
    for term in terms:
        text = re.sub(re.escape(term), "[redacted]", text, flags=re.IGNORECASE)
    return text


def fenced(text: str) -> str:
    fence = "`" * max(3, max((len(run) for run in re.findall(r"`+", text)), default=0) + 1)
    return f"{fence}\n{text.rstrip()}\n{fence}"


def cut(text: str) -> str:
    if len(text) <= MAX_RESULT_CHARS:
        return text
    return text[:MAX_RESULT_CHARS] + f"\n… [cut: {len(text) - MAX_RESULT_CHARS} more characters]"


def result_text(content) -> str:
    if isinstance(content, str):
        return content
    parts = []
    for block in content or []:
        parts.append(block.get("text", "") if block.get("type") == "text" else f"[{block.get('type')}]")
    return "\n".join(parts)


def render(entry: dict) -> list[str]:
    message = entry.get("message") or {}
    content = message.get("content")
    blocks = [{"type": "text", "text": content}] if isinstance(content, str) else (content or [])
    out: list[str] = []
    for block in blocks:
        kind = block.get("type")
        if kind == "text" and block.get("text", "").strip():
            out.append(f"## {'Developer' if entry['type'] == 'user' else 'Assistant'}\n\n{block['text'].strip()}")
        elif kind == "thinking" and block.get("thinking", "").strip():
            out.append(f"<details><summary>Assistant reasoning</summary>\n\n{block['thinking'].strip()}\n\n</details>")
        elif kind == "tool_use":
            call = json.dumps(block.get("input", {}), indent=2, ensure_ascii=False)
            out.append(f"**Tool call — {block.get('name')}**\n\n{fenced(cut(call))}")
        elif kind == "tool_result":
            body = fenced(cut(result_text(block.get("content"))))
            out.append(f"<details><summary>Tool result</summary>\n\n{body}\n\n</details>")
    return out


def export(path: Path, terms: list[str]) -> Path:
    # split("\n"), not splitlines(): JSON leaves U+2028 unescaped and splitlines would cut a record there.
    entries = [json.loads(line) for line in path.read_text(encoding="utf-8").split("\n") if line.strip()]
    conversation = [
        e
        for e in entries
        # isMeta marks what the tool itself inserted as a "user" record (command echoes, caveats).
        if e.get("type") in ("user", "assistant") and not e.get("isSidechain") and not e.get("isMeta")
    ]
    started = next((e.get("timestamp", "") for e in conversation), "")[:10]
    parts = [f"# Claude Code session {path.stem[:8]} — {started}"]
    for entry in conversation:
        parts.extend(render(entry))
    OUT_DIR.mkdir(exist_ok=True)
    target = OUT_DIR / f"{started}-{path.stem[:8]}.md"
    target.write_text(redact("\n\n".join(parts), terms) + "\n", encoding="utf-8")
    return target


def main() -> int:
    source = transcripts_dir()
    sessions = sorted(source.glob("*.jsonl"), key=lambda p: p.stat().st_mtime)
    if not sessions:
        print(f"No transcripts in {source}")
        return 1
    terms = load_terms()
    for session in sessions:
        target = export(session, terms)
        print(f"{target.relative_to(REPO)}  ({target.stat().st_size // 1024} KB)")
    print(f"{len(terms)} redaction terms from {REDACT_FILE.name}" if terms else f"No {REDACT_FILE.name}: patterns only")
    return 0


if __name__ == "__main__":
    sys.exit(main())
