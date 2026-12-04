#!/usr/bin/env python3
"""Pull everything around one deal into a folder: the deal, the company, the people on it,
and every note, call, meeting and email. Read-only: it only reads.

Usage: pull_deal.py --deal 123456789 --out deal
Needs HUBSPOT_TOKEN in the environment. Standard library only.
"""
import argparse
import html
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ.get("HUBSPOT_BASE", "https://api.hubapi.com")
TOKEN = os.environ.get("HUBSPOT_TOKEN", "")
VERSION = os.environ.get("HUBSPOT_API_VERSION", "2026-09")
REVIEW_MARK = "Loss review ·"  # the agent's own note starts with this, and is never read back as evidence

DEAL_PROPS = ["dealname", "amount", "dealstage", "closedate", "closed_lost_reason", "deal_bdr", "deal_ae", "deal_sa"]
ACTIVITY_PROPS = {
    "notes": ["hs_timestamp", "hs_note_body"],
    "calls": ["hs_timestamp", "hs_call_title", "hs_call_body", "hs_call_duration"],
    "meetings": ["hs_timestamp", "hs_meeting_title", "hs_meeting_body", "hs_internal_meeting_notes", "hs_meeting_start_time", "hs_meeting_end_time"],
    "emails": ["hs_timestamp", "hs_email_subject", "hs_email_text", "hs_email_html", "hs_email_direction", "hs_email_from_firstname", "hs_email_from_lastname"],
}


def objects(kind, rest=""):
    return f"/crm/v3/objects/{kind}{rest}" if VERSION == "legacy" else f"/crm/objects/{VERSION}/{kind}{rest}"


def associations(a, b):
    if VERSION == "legacy":
        return f"/crm/v4/associations/{a}/{b}/batch/read"
    return f"/crm/associations/{VERSION}/{a}/{b}/batch/read"


def post(path, body):
    """Returns the parsed answer, or None when the key is not allowed to read this kind of record."""
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode(),
        method="POST",
        headers={"Authorization": f"Bearer {TOKEN}", "Content-Type": "application/json"},
    )
    for attempt in range(4):
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return json.load(response)
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt < 3:
                time.sleep(1.5 * (attempt + 1))
                continue
            if error.code == 403:
                return None
            sys.exit(f"HubSpot said {error.code} to POST {path}: {error.read().decode()[:300]}")
        except (urllib.error.URLError, TimeoutError) as error:
            if attempt < 3:  # a slow network or a busy proxy: try again before giving up
                time.sleep(1.5 * (attempt + 1))
                continue
            sys.exit(f"Could not reach HubSpot at {BASE}: {getattr(error, 'reason', error)}")


def read(kind, ids, properties):
    records = []
    for i in range(0, len(ids), 100):
        answer = post(objects(kind, "/batch/read"), {"properties": properties, "inputs": [{"id": x} for x in ids[i : i + 100]]})
        if answer is None:
            return None
        records += answer.get("results", [])
    return records


def linked(deal_id, kind):
    answer = post(associations("deals", kind), {"inputs": [{"id": deal_id}]})
    if answer is None:
        return None
    return sorted({str(t["toObjectId"]) for row in answer.get("results", []) for t in row.get("to", [])})


def plain(text):
    text = re.sub(r"<br\s*/?>|</p>|</li>|</div>", "\n", text or "", flags=re.I)
    text = html.unescape(re.sub(r"<[^>]+>", "", text))
    lines = [re.sub(r"[ \t]+", " ", line).strip() for line in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def from_hubspot(deal_id):
    if not TOKEN:
        sys.exit("HUBSPOT_TOKEN is not set.")
    found = read("deals", [deal_id], DEAL_PROPS)
    if not found:
        sys.exit(f"No deal with ID {deal_id}, or this key cannot read deals.")
    p = found[0]["properties"]
    deal = {
        "id": str(found[0]["id"]), "name": p.get("dealname") or "", "amount": float(p.get("amount") or 0),
        "stage": p.get("dealstage") or "", "close_date": (p.get("closedate") or "")[:10], "rep_reason": p.get("closed_lost_reason") or "",
        "bdr": p.get("deal_bdr") or "", "ae": p.get("deal_ae") or "", "sa": p.get("deal_sa") or "",
    }
    skipped = []

    company = None
    ids = linked(deal_id, "companies")
    records = read("companies", ids, ["name", "domain", "description", "numberofemployees", "annualrevenue", "city", "country"]) if ids else []
    if ids is None or records is None:
        skipped.append("companies")
    elif records:
        c = records[0]["properties"]
        company = {
            "name": c.get("name") or "", "domain": c.get("domain") or "", "description": c.get("description") or "",
            "employees": c.get("numberofemployees") or "", "revenue": c.get("annualrevenue") or "",
            "city": c.get("city") or "", "country": c.get("country") or "",
        }

    people = []
    ids = linked(deal_id, "contacts")
    records = read("contacts", ids, ["firstname", "lastname", "jobtitle", "hs_buying_role"]) if ids else []
    if ids is None or records is None:
        skipped.append("contacts")
    for record in records or []:
        c = record["properties"]
        role = (c.get("hs_buying_role") or "").strip(";").replace(";", ", ").replace("_", " ").lower()
        people.append({"name": f"{c.get('firstname') or ''} {c.get('lastname') or ''}".strip(), "title": c.get("jobtitle") or "", "role": role})

    activities = []
    for kind, properties in ACTIVITY_PROPS.items():
        ids = linked(deal_id, kind)
        records = read(kind, ids, properties) if ids else []
        if ids is None or records is None:
            skipped.append(kind)
            continue
        for record in records:
            a = record["properties"]
            stamp = a.get("hs_timestamp") or ""
            item = {"type": kind[:-1], "date": stamp[:10], "time": stamp[11:16], "title": "", "meta": "", "body": ""}
            if kind == "notes":
                item["body"] = plain(a.get("hs_note_body"))
                if item["body"].startswith(REVIEW_MARK):
                    continue
            elif kind == "calls":
                item["title"] = a.get("hs_call_title") or "Call"
                item["body"] = plain(a.get("hs_call_body"))
                if a.get("hs_call_duration"):
                    item["meta"] = f"{round(float(a['hs_call_duration']) / 60000)} min"
            elif kind == "meetings":
                item["title"] = a.get("hs_meeting_title") or "Meeting"
                item["body"] = "\n\n".join(x for x in [plain(a.get("hs_meeting_body")), plain(a.get("hs_internal_meeting_notes"))] if x)
                start, end = a.get("hs_meeting_start_time"), a.get("hs_meeting_end_time")
                if start and end:
                    seconds = time.mktime(time.strptime(end[:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.strptime(start[:19], "%Y-%m-%dT%H:%M:%S"))
                    item["meta"] = f"{round(seconds / 60)} min"
            else:
                item["title"] = a.get("hs_email_subject") or "(no subject)"
                item["body"] = plain(a.get("hs_email_text") or a.get("hs_email_html"))
                sender = f"{a.get('hs_email_from_firstname') or ''} {a.get('hs_email_from_lastname') or ''}".strip()
                received = (a.get("hs_email_direction") or "") == "INCOMING_EMAIL"
                item["meta"] = ("received" if received else "sent by us") + (f", from {sender}" if sender else "")
            activities.append(item)
    return {"deal": deal, "company": company, "people": people, "activities": activities, "skipped": skipped}


def from_json(path, key):
    """The same deal file from the seed data, with no HubSpot. Used to build the test sheet."""
    with open(path, encoding="utf-8") as handle:
        deals = json.load(handle)
    match = [d for d in deals if d["key"] == key or d["name"] == key]
    if not match:
        sys.exit(f"No deal called {key} in {path}.")
    d = match[0]
    deal = {
        "id": d["key"], "name": d["name"], "amount": d["amount"], "stage": d["stage"], "close_date": d["closeDate"],
        "rep_reason": d["repReason"], "bdr": d["team"]["bdr"], "ae": d["team"]["ae"], "sa": d["team"]["sa"],
    }
    company = dict(d["company"])
    people = [{"name": f"{p['first']} {p['last']}", "title": p["title"], "role": p["role"].replace("_", " ").lower()} for p in d["people"]]
    activities = []
    for a in d["activities"]:
        meta = f"{a['minutes']} min" if a.get("minutes") else ""
        if a["type"] == "email":
            meta = ("received" if a.get("direction") == "in" else "sent by us") + (f", from {a['from']}" if a.get("from") else "")
        activities.append({"type": a["type"], "date": a["date"], "time": a["time"], "title": a["title"], "meta": meta, "body": a["body"]})
    return {"deal": deal, "company": company, "people": people, "activities": activities, "skipped": []}


def money(value):
    try:
        return f"EUR {float(value):,.0f}"
    except (TypeError, ValueError):
        return "unknown"


def write(data, out, bundle):
    deal, company, people = data["deal"], data["company"], data["people"]
    activities = sorted(data["activities"], key=lambda a: (a["date"], a["time"]))
    os.makedirs(os.path.join(out, "activities"), exist_ok=True)

    files, index, total_words = [], [], 0
    for number, a in enumerate(activities, start=1):
        name = f"{number:02d}-{a['date']}-{a['type']}.md"
        title = a["title"] or "Note"
        if a["type"] == "email":
            title = f"Email: {title}"
        header = " · ".join(x for x in [f"{a['date']} {a['time']}".strip(), a["type"], a["meta"]] if x)
        text = f"# {title}\n{header}\n\n{a['body']}\n"
        with open(os.path.join(out, "activities", name), "w", encoding="utf-8") as handle:
            handle.write(text)
        words = len(a["body"].split())
        total_words += words
        files.append(text)
        index.append(f"{number:02d}  {a['date']}  {a['type']:<8}{title[:58]:<60}{words:>5} words  activities/{name}")

    team = ", ".join(f"{name} ({role})" for name, role in [(deal["bdr"], "BDR"), (deal["ae"], "AE"), (deal["sa"], "solution architect")] if name)
    lines = [
        f"# {deal['name']}",
        "",
        f"Deal ID: {deal['id']} · Amount: {money(deal['amount'])} · Stage: {deal['stage']} · Close date: {deal['close_date'] or 'none'}",
        f"Closed-lost reason entered by the rep: {deal['rep_reason'] or '(left blank)'}",
        f"Our team: {team or 'not recorded on the deal'}",
    ]
    if activities:
        lines.append(f"First activity: {activities[0]['date']} · Last activity: {activities[-1]['date']}")
    lines += ["", "## Company"]
    if company:
        place = ", ".join(x for x in [company["city"], company["country"]] if x)
        lines.append(" · ".join(x for x in [company["name"], company["domain"], place] if x))
        size = " · ".join(
            x for x in [
                f"{float(company['employees']):,.0f} employees" if company["employees"] else "",
                f"revenue {money(company['revenue'])}" if company["revenue"] else "",
            ] if x
        )
        lines.append(" ".join(x for x in [company["description"], size] if x))
    else:
        lines.append("No company is linked to this deal.")
    lines += ["", "## People on the deal (buyer side)"]
    lines += [f"- {p['name']}, {p['title'] or 'no title'}" + (f" (buying role: {p['role']})" if p["role"] else "") for p in people] or ["No contacts are linked to this deal."]
    lines += ["", f"## Activities ({len(activities)}, about {total_words:,} words)"]
    lines += index or ["No activities found on this deal."]
    if data["skipped"]:
        lines += ["", f"Not readable with this key, and left out: {', '.join(data['skipped'])}."]
    summary = "\n".join(lines) + "\n"

    with open(os.path.join(out, "summary.md"), "w", encoding="utf-8") as handle:
        handle.write(summary)
    if bundle:
        with open(os.path.join(out, "all.md"), "w", encoding="utf-8") as handle:
            handle.write(summary + "".join(f"\n---\n\n{text}" for text in files))
    print(summary)
    print(f"Wrote {out}/summary.md and {len(activities)} files in {out}/activities/.")
    if activities:
        print(f"Next: call digest_files with dir {out}/activities and instructions $SKILLS/loss-review/digest.md.")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--deal", required=True, help="HubSpot deal ID")
    parser.add_argument("--out", default="deal", help="folder to write")
    parser.add_argument("--from-json", help="read the deal from a seed file, not from HubSpot")
    parser.add_argument("--bundle", action="store_true", help="also write all.md: the summary and every activity in one file")
    args = parser.parse_args()
    data = from_json(args.from_json, args.deal) if args.from_json else from_hubspot(args.deal)
    write(data, args.out, args.bundle)


if __name__ == "__main__":
    main()
