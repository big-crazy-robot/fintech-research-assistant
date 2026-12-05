from scripts.export_ai_log import redact


def test_redaction_covers_both_slashes_and_any_letter_case():
    text = (
        r"C:\Users\jsmith\proj c:\\users\\JSmith\\x /c/Users/jsmith/y "
        "John.Smith@Gmail.COM evil@example.com.attacker.org you@example.com Project Zeta"
    )
    redacted = redact(text, ["project zeta"])
    assert "smith" not in redacted.lower() and "attacker" not in redacted and "Zeta" not in redacted
    assert "you@example.com" in redacted and r"C:\Users\[user]\proj" in redacted
