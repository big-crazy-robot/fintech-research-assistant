"""Turn a filing's HTML into text lines and cut out the sections worth indexing.

An annual report is one huge HTML file. Its parts are announced by "Item N." headings, the same in
every filing of a form type, so a small heading scanner is enough — and easy to explain. (Ready-made
SEC parsers exist, e.g. edgartools; they were left out to keep this step transparent.)
"""

import re

from lxml import html as lxml_html

# The sections where other companies, people and products are named.
WANTED_SECTIONS: dict[str, dict[str, str]] = {
    "10-K": {
        "1": "Business",
        "1A": "Risk Factors",
        "7": "Management's Discussion and Analysis",
    },
    "20-F": {
        "3": "Key Information and Risk Factors",
        "4": "Information on the Company",
        "5": "Operating and Financial Review",
        "6": "Directors, Senior Management and Employees",
        "7": "Major Shareholders and Related Party Transactions",
    },
}

ITEM_HEADING = re.compile(r"^item\s+(\d{1,2}[a-d]?)\b", re.IGNORECASE)
MAX_HEADING_CHARS = 200  # a heading is short; a sentence that merely starts with "Item 7" is not
MIN_SECTION_CHARS = 3000  # anything shorter is a table-of-contents entry, not the section

BLOCK_TAGS = {"p", "div", "li", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "table", "td", "th"}
HIDDEN = re.compile(r"display\s*:\s*none", re.IGNORECASE)
PAGE_NOISE = re.compile(r"^(\d{1,3}|table of contents)$", re.IGNORECASE)


class SectionError(ValueError):
    pass


def _clean(text: str) -> str:
    text = re.sub(r"\s+", " ", text.replace("\xa0", " ")).strip()
    # Filing HTML often puts the closing punctuation in its own tag, which leaves "in 2018 ." behind.
    return re.sub(r" ([.,;:])(?= |$)", r"\1", text)


def html_to_lines(document: bytes) -> list[str]:
    """One line per paragraph or table row, in document order."""
    root = lxml_html.fromstring(document)
    for element in root.xpath("//script | //style | //head"):
        element.drop_tree()
    for element in root.xpath("//*[@style]"):
        # Inline XBRL keeps machine-readable facts in hidden blocks; they are not report text.
        if HIDDEN.search(element.get("style", "")) and element.getparent() is not None:
            element.drop_tree()

    lines: list[str] = []

    def emit(text: str) -> None:
        text = _clean(text)
        if text and not PAGE_NOISE.match(text):
            lines.append(text)

    def has_block_child(element) -> bool:
        return any(isinstance(d.tag, str) and d.tag in BLOCK_TAGS for d in element.iterdescendants())

    def walk(element) -> None:
        if not isinstance(element.tag, str):  # comments, processing instructions
            return
        if element.tag == "tr":  # a table row is one line, its cells separated by spaces
            emit(" ".join(cell.text_content() for cell in element.xpath("./td | ./th")))
            return
        if not has_block_child(element):  # a paragraph is one line
            emit(element.text_content())
            return
        emit(element.text or "")
        for child in element:
            walk(child)
            emit(child.tail or "")

    walk(root)
    return lines


def drop_page_footers(lines: list[str], footers: list[str]) -> list[str]:
    """Remove the running footer some reports print on every page: one of `footers`, then a page number."""
    if not footers:
        return lines
    footer = re.compile(rf"^(?:{'|'.join(map(re.escape, footers))}) \d{{1,3}}$")
    return [line for line in lines if not footer.match(line)]


def cut_sections(lines: list[str], form: str, own_headings: dict[str, str | None] | None = None) -> dict[str, str]:
    """Return {section name: text} for the wanted parts of a report.

    Every heading starts a span that runs to the next heading. The table of contents lists the same
    headings, so each is found more than once: the longest span is the real section.

    Headings are the form's "Item N" lines. A report that does not follow the Item order (Intel's)
    passes `own_headings` instead: {heading line: section name}, with None for a heading that only
    marks where the previous section ends.
    """
    if own_headings is None:
        wanted = WANTED_SECTIONS[form]

        def heading_key(line: str) -> str | None:
            match = ITEM_HEADING.match(line)
            return match.group(1).upper() if match else None
    else:
        wanted = {_plain(title): name for title, name in own_headings.items() if name}
        known = {_plain(title) for title in own_headings}

        def heading_key(line: str) -> str | None:
            return _plain(line) if _plain(line) in known else None

    headings = [
        (index, key)
        for index, line in enumerate(lines)
        if len(line) <= MAX_HEADING_CHARS and (key := heading_key(line))
    ]
    longest: dict[str, str] = {}
    for position, (start, key) in enumerate(headings):
        if key not in wanted:
            continue
        end = headings[position + 1][0] if position + 1 < len(headings) else len(lines)
        text = "\n".join(lines[start + 1 : end])
        if len(text) > len(longest.get(key, "")):
            longest[key] = text

    missing = [name for key, name in wanted.items() if len(longest.get(key, "")) < MIN_SECTION_CHARS]
    if missing:
        raise SectionError(f"Could not find these sections by their headings: {', '.join(missing)}")
    return {name: longest[key] for key, name in wanted.items()}


def _plain(heading: str) -> str:
    return heading.lower().replace("’", "'").strip()
