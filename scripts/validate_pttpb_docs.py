from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
FILES = [
    ROOT / "README.md",
    ROOT / "docs/readiness/INDEX.md",
    ROOT / "docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md",
    ROOT / "docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md",
    ROOT / "docs/data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md",
    ROOT / "docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md",
    ROOT / "docs/product/FUNCTIONAL-REQUIREMENTS-v1.0.md",
    ROOT / "docs/testing/ACCEPTANCE-TEST-CATALOGUE-v1.0.md",
    ROOT / "docs/testing/UAT-TEST-SCRIPTS-v1.0.md",
    ROOT / "docs/technical/RP0-PROVIDER-CAPACITY-BASELINE-2026-12-24.md",
]

errors = []
for file in FILES:
    if not file.exists():
        errors.append(f"Missing required document: {file.relative_to(ROOT)}")
        continue
    text = file.read_text(encoding="utf-8")
    for match in re.finditer(r"\]\(([^)]+)\)", text):
        target = match.group(1).strip()
        if not target or target.startswith(("http://", "https://", "mailto:", "#")):
            continue
        target = target.split("#", 1)[0]
        if not target:
            continue
        resolved = (file.parent / target).resolve()
        if not resolved.exists():
            errors.append(
                f"Broken local link in {file.relative_to(ROOT)}: {target}"
            )

decisions = (ROOT / "docs/readiness/FINAL-DECISIONS-AND-ASSUMPTIONS-v1.0.md").read_text(encoding="utf-8")
master = (ROOT / "docs/data/MASTER-DATA-FINAL-SPECIFICATION-v1.0.md").read_text(encoding="utf-8")
stages = (ROOT / "docs/workflow/WORK-STAGE-EVIDENCE-SPECIFICATION-v1.0.md").read_text(encoding="utf-8")
audit = (ROOT / "docs/readiness/FINAL-PRE-IMPLEMENTATION-AUDIT-v1.0.md").read_text(encoding="utf-8")

required = [
    ("six Ticket stages", "Work Preparation" in decisions and "Final Documentation & Handover" in decisions),
    ("two Batch activities", "OUTBOUND_MOBILIZATION" in decisions and "RETURN_MOBILIZATION" in decisions),
    ("Report Ticket Customer-only rule", "Customer only" in decisions),
    ("No Vehicle Master", "No Vehicle Master" in master),
    ("GPS identity constraints", "SN, IMEI, Unit ID and GSM" in master),
    ("Dismantle linked transaction", "linked Dismantle transaction" in master),
    ("WITA report periods", "Monday 00:00 WITA" in decisions),
    ("Backup A", "daily automatic encrypted backup to Google Drive" in decisions),
    ("Technical HOLD", "TECHNICAL READINESS: NOT PROVEN" in audit and "HOLD" in audit),
    ("Six-stage evidence matrix", "Type-specific evidence matrix" in stages),
]
for label, ok in required:
    if not ok:
        errors.append(f"Required invariant missing: {label}")

if errors:
    print("\n".join(f"ERROR: {e}" for e in errors))
    sys.exit(1)

print(f"PT TPB documentation validation PASS: {len(FILES)} required documents and all invariant checks.")
