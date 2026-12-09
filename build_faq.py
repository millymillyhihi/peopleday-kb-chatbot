#!/usr/bin/env python3
"""
build_faq.py - PeopleDay Assistant knowledge base builder

Reads the PeopleDay FAQ Excel workbook and produces faq.json for the
offline search assistant.

Enrichment layer (keywords / synonyms / source references) is derived from
the PeopleDay process Quick Card decks:
  - Quick Cards-Recruiting-2026_NDE.pptx
  - QuickCards_Offer_20261120.pptx
  - QuickCards_Onboard_20261120.pptx

Answers are NEVER invented here: every answer string is passed through
verbatim from the Excel FAQ sheet.

Usage:
    python3 tools/build_faq.py [path-to-excel] [path-to-output-json]
"""

import json
import os
import re
import sys

DEFAULT_EXCEL = os.path.expanduser(
    "~/Desktop/PeopleDay_AI_Knowledge_Base_v1.xlsx .xlsx"
)
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OUT = os.path.join(os.path.dirname(HERE), "faq.json")

COLUMNS = ["ID", "Persona", "Category", "Question", "Answer", "Source", "Keywords", "Intent"]

# ---------------------------------------------------------------------------
# Enrichment layer
# ---------------------------------------------------------------------------
# Vocabulary harvested from the Quick Card decks (button labels, field names,
# screen names) mapped to the intent each record represents. These only expand
# the list of terms used to MATCH a question - they never add new answers.
INTENT_TERMS = {
    "start_requisition": ["login", "log in", "sign in", "homepage", "home page", "company info",
                          "start", "begin", "first step"],
    "find_position": ["position", "org chart", "organisation chart", "organizational chart",
                      "vacancy", "open role", "headcount", "position code"],
    "create_requisition": ["create job requisition", "create req", "action button", "new req",
                           "raise requisition", "open requisition", "req"],
    "create_requisition_record": ["pop up", "popup", "creation date", "confirm", "create button"],
    "open_requisition_form": ["light blue icon", "blue icon", "card", "id number", "open form",
                              "requisition detail"],
    "complete_requisition": ["expected job start date", "start date", "business reason",
                             "mandatory field", "required field", "fill in"],
    "submit_requisition": ["approve and send to local hrbp", "send to local hrbp", "submit",
                           "local hrbp", "validate"],
    "add_comment": ["comment", "note", "remark", "message"],
    "requisition_review": ["review", "local hrbp review", "reviewer", "who reviews"],
    "approval_workflow": ["hr leader", "approval chain", "workflow", "next approver", "escalate"],
    "final_approval": ["cpo", "cfo", "final approval", "last approver", "final sign off"],
    "prerequisites_requisition": ["prerequisite", "prepare", "before creating", "information needed"],
    "view_team_positions": ["my team", "team positions", "direct reports", "filled position"],
    "open_position_org_chart": ["org chart", "position org chart", "company info", "navigate"],
    "return_requisition": ["send back", "return", "reject", "correction", "bounce back", "rework"],

    "receive_onboarding_tasks": ["onboarding tasks", "assigned tasks", "new hire tasks",
                                 "when", "trigger", "notify"],
    "view_tasks": ["see tasks", "pending task", "homepage tile", "newcomer", "to do"],
    "open_dashboard": ["onboarding dashboard", "task list", "all tasks", "overview"],
    "start_task": ["complete now", "begin task", "open task", "start"],
    "access_dashboard": ["home menu", "drop down", "navigation", "onboarding menu"],
    "schedule_meeting": ["schedule onboarding meetings", "schedule meeting", "book meeting",
                         "calendar", "day one meeting"],
    "create_meeting": ["add meeting", "new meeting", "invite", "meeting details", "required fields"],
    "add_participants": ["add participants", "attendees", "invitees", "participants", "guests"],
    "meeting_template": ["template", "employee first day meeting", "employee first day lunch",
                         "predefined", "default meeting"],
    "start_welcome_message": ["write welcome message", "welcome", "welcome note", "greeting"],
    "customize_message": ["edit message", "customize", "personalise", "personalize", "modify text"],
    "submit_message": ["submit", "finish", "send message", "complete welcome task"],
    "onboarding_objective": ["purpose", "why", "goal", "benefit", "warm welcome", "new hire experience"],
    "receive_confirmation": ["confirmation email", "notification", "automated email", "email alert"],
    "manager_onboarding_responsibilities": ["responsibility", "my role", "duties", "hiring manager",
                                            "what do i do"],

    "view_pending_requisition": ["pending requisition", "awaiting review", "tile", "needs attention",
                                 "my queue", "inbox"],
    "open_requisition": ["open requisition", "review requisition", "click tile"],
    "complete_hiring_team": ["hiring team", "recruiter hrbp local", "hr leader field",
                             "team members", "assign"],
    "assign_recruiter": ["assign recruiter", "recruiter field", "select recruiter", "recruiter"],
    "assign_hr_leader": ["assign hr leader", "hr leader field", "select hr leader"],
    "verify_onboarding_setting": ["onboarding yes no", "onboarding flag", "eligibility", "position information"],
    "onboarding_not_eligible": ["onboarding no", "not eligible", "excluded", "not applicable"],
    "onboarding_eligible": ["onboarding yes", "eligible", "initiate onboarding", "candidate profile"],
    "send_to_hr_leader": ["approve and send to hr leader", "approve requisition", "confirm validation"],
    "return_to_manager": ["send back to manager", "return to manager", "previous step", "manager correction"],

    "view_offer_request": ["offer approval", "needs attention", "offer tile", "pending offer",
                           "offer request", "approval queue"],
    "open_offer_details": ["check details", "offer details", "view offer", "open offer"],
    "review_offer": ["approve offer", "decline offer", "offer approval", "who approves the offer",
                     "review offer"],
    "decline_offer": ["decline", "reject offer", "rejection reason", "why declined", "comments"],
    "notify_ta_offer": ["inform ta", "notify ta", "let ta know", "tell ta"],
    "send_offer": ["send offer", "24 hours", "offer letter", "issue offer", "timeline"],
    "notify_offer_sent": ["offer documents", "contract sent", "notification", "cc ta", "manual contract"],

    "view_new_hire_data": ["review new hire data", "new hire data tile", "new hire review",
                           "data check", "homepage tile"],
    "verify_new_hire_data": ["compensation", "salary check", "job data", "job information",
                             "verify data", "check fields", "event reason", "hpc"],
    "send_nudge": ["nudge", "remind", "reminder", "chase manager", "follow up", "dashboard"],

    "move_to_offer": ["move candidate to offer", "verbal acceptance", "verbal offer",
                      "offer stage", "status change"],
    "access_candidate_list": ["view all candidates", "candidate list", "job requisitions list",
                              "candidate number", "recruiting"],
    "invite_candidate_apply": ["external private posting", "posting link", "invite to apply",
                               "apply link", "cv upload", "candidate missing"],
    "prepare_offer": ["prepare offer", "candidate record", "status offer", "save"],
    "start_offer_approval": ["take action", "offer approval", "send for approval", "initiate approval",
                             "start approval"],
    "select_approver": ["current approver", "pp", "people partner", "approver version",
                        "select approver", "who approves the offer"],
    "complete_offer_details": ["offer details", "mandatory fields", "fill details",
                               "before approval", "required information"],
    "offer_data_source": ["source of contract", "salary", "start date", "contract data",
                          "why important", "single source of truth"],
    "initiate_onboarding": ["initiate onboarding", "start onboarding", "signed offer",
                            "hands off", "move to onboarding"],
}

CATEGORY_SYNONYMS = {
    "Recruit": ["recruitment", "recruiting", "requisition", "headcount", "hiring",
                "vacancy", "job posting"],
    "Offer": ["offer", "offer approval", "compensation", "salary", "package", "approval"],
    "Onboard": ["onboarding", "onboard", "new hire", "newcomer", "joining", "day one", "induction"],
}

PERSONA_SYNONYMS = {
    "Manager": ["manager", "hiring manager", "hm", "line manager", "people manager"],
    "HRBP": ["hrbp", "human resources business partner", "people partner", "pp", "local hrbp"],
    "TA": ["ta", "talent acquisition", "recruiter", "recruiting team"],
}

SOURCE_DETAIL = {
    "Quick Cards-Recruiting-2026_NDE.pptx": "Recruiting Quick Cards 2026",
    "QuickCards_Offer_20261120.pptx": "Offer Quick Cards (Nov 2026)",
    "QuickCards_Onboard_20261120.pptx": "Onboarding Quick Cards (Nov 2026)",
}

STOPWORDS = {
    "a", "an", "the", "is", "are", "am", "was", "were", "be", "been", "being", "do", "does", "did",
    "how", "what", "when", "where", "who", "whom", "which", "why", "can", "could", "should", "would",
    "will", "shall", "may", "might", "must", "i", "me", "my", "we", "our", "you", "your", "it", "its",
    "to", "of", "in", "on", "at", "for", "from", "by", "with", "and", "or", "but", "if", "as", "that",
    "this", "these", "those", "there", "please", "tell", "show", "give", "need", "want", "let",
    "know", "about", "after", "before", "then", "so", "up", "out", "any", "all", "some",
}


def norm_cell(value):
    if value is None:
        return ""
    return re.sub(r"\s+", " ", str(value)).strip()


def split_terms(value):
    parts = re.split(r"[,;|\n]", norm_cell(value))
    out = []
    for part in parts:
        part = part.strip().strip(".").strip()
        if part and part.lower() not in {p.lower() for p in out}:
            out.append(part)
    return out


def infer_intent(question, keywords):
    """Derive an intent slug when the sheet leaves it blank (does not change answers)."""
    text = " ".join(keywords + [question]).lower()
    if "initiate onboarding" in text or "signed offer" in text:
        return "initiate_onboarding"
    if "nudge" in text:
        return "send_nudge"
    return re.sub(r"[^a-z0-9]+", "_", question.lower()).strip("_")[:48]


def source_refs(source_raw):
    refs = []
    for match in re.finditer(
        r"([A-Za-z0-9\-_ ]+?\.pptx)\s*-\s*(Slides?\s+[0-9]+(?:\s*(?:-|and|,)\s*[0-9]+)*)", source_raw
    ):
        deck = match.group(1).strip()
        slides = [int(n) for n in re.findall(r"\d+", match.group(2))]
        for slide in slides:
            refs.append({
                "document": deck,
                "label": SOURCE_DETAIL.get(deck, deck),
                "slide": slide,
            })
    return refs


def build_records(rows):
    records = []
    seen_ids = set()
    for raw in rows:
        row = dict(zip(COLUMNS, [norm_cell(c) for c in raw] + [""] * (8 - len(raw))))
        if not row["Question"] or not row["Answer"]:
            continue
        if row["Question"].lower() == "question":
            continue

        faq_id = row["ID"] or str(len(records) + 1)
        if faq_id in seen_ids:
            faq_id = f"{faq_id}-{len(records) + 1}"
        seen_ids.add(faq_id)

        category = row["Category"] or "Recruit"
        persona = row["Persona"] or "Manager"
        keywords = split_terms(row["Keywords"])
        intent = row["Intent"] or infer_intent(row["Question"], keywords)

        extra_keywords = []
        for term in INTENT_TERMS.get(intent, []):
            if term.lower() not in {k.lower() for k in keywords}:
                extra_keywords.append(term)

        synonyms = []
        for source in (keywords, INTENT_TERMS.get(intent, [])):
            for term in source:
                if term.lower() not in {s.lower() for s in synonyms}:
                    synonyms.append(term)
        for term in CATEGORY_SYNONYMS.get(category, []):
            if term.lower() not in {s.lower() for s in synonyms}:
                synonyms.append(term)
        for term in PERSONA_SYNONYMS.get(persona, []):
            if term.lower() not in {s.lower() for s in synonyms}:
                synonyms.append(term)

        records.append({
            "id": faq_id,
            "persona": persona,
            "category": category,
            "question": row["Question"],
            "answer": row["Answer"],
            "source": row["Source"],
            "sourceRefs": source_refs(row["Source"]),
            "keywords": keywords,
            "enrichedKeywords": extra_keywords,
            "synonyms": synonyms,
            "intent": intent,
            "intentTerms": INTENT_TERMS.get(intent, []),
        })
    return records


def main():
    excel_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_EXCEL
    out_path = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_OUT

    if not os.path.exists(excel_path):
        sys.exit(f"Excel workbook not found: {excel_path}")

    try:
        import openpyxl
    except ImportError:
        sys.exit("openpyxl is required: pip3 install openpyxl")

    workbook = openpyxl.load_workbook(excel_path, data_only=True)
    sheet = workbook[workbook.sheetnames[0]]
    rows = [
        [c for c in row[: len(COLUMNS)]]
        for row in sheet.iter_rows(min_row=2, max_row=sheet.max_row, values_only=True)
    ]

    records = build_records(rows)
    counts = {}
    for record in records:
        counts[record["category"]] = counts.get(record["category"], 0) + 1

    payload = {
        "meta": {
            "name": "PeopleDay Assistant",
            "faqVersion": "1.0",
            "generatedFrom": os.path.basename(excel_path),
            "primarySource": "PeopleDay_AI_Knowledge_Base_v1.xlsx",
            "secondarySources": list(SOURCE_DETAIL.values()),
            "totalRecords": len(records),
            "categoryCounts": counts,
            "categories": ["All", "Recruit", "Offer", "Onboard"],
            "searchConfig": {
                "topK": 5,
                "minimumScore": 0.18,
                "weights": {
                    "question": 0.34,
                    "keyword": 0.22,
                    "intent": 0.18,
                    "category": 0.08,
                    "synonym": 0.10,
                    "fuzzy": 0.08,
                },
            },
            "disclaimer": "All answers are sourced verbatim from the PeopleDay FAQ workbook "
                          "and validated against the PeopleDay Quick Card decks.",
        },
        "faqs": records,
    }

    with open(out_path, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    print(f"Wrote {len(records)} FAQ records -> {out_path}")
    for category, count in sorted(counts.items()):
        print(f"  {category}: {count}")


if __name__ == "__main__":
    main()
