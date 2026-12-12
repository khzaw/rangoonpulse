"""Fill an empty current pull week from Midtown's dated, printable shipping list."""

import re
import shutil
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

SOURCE = "midtown"
URL = "https://www.midtowncomics.com/weekly-release-home/print"
HEADERS = ["#", "Title", "Release Date", "Price", "Category", "Manufacturer"]
REGULAR = re.compile(r"(.+?) #(\d+(?:\.\d+)?)(?: \(One Shot\))?(?: Cover A Regular .+)?", re.I)


def install(original, directory):
    """Keep the image's fallback loop, adding a source only on a known interface."""
    code = original.read_text()
    if "SOURCES = (metron_source, cv_source)" in code.splitlines():
        code += "\nfrom . import midtown\nSOURCES += (midtown,)\n"
    else:
        print("Comicarr's sources changed, leaving the built-in pull list unchanged", file=sys.stderr)
    shutil.copyfile(__file__, directory / "midtown.py")
    (directory / "fallback.py").write_text(code)


def releases(html, wednesday):
    from bs4 import BeautifulSoup

    if b"</table>" not in html:
        raise ValueError("incomplete Midtown release table")
    page = BeautifulSoup(html, "html.parser")
    heading = page.find("h3")
    # The heading pads single-digit days, while the table omits the zero.
    heading_format = "Weekly Release - Ship to Home For %B %d, %Y"
    if not heading or datetime.strptime(heading.get_text(strip=True), heading_format).date() != wednesday:
        raise ValueError("Midtown returned a different week")
    table = page.find("table")
    if not table or [cell.get_text(strip=True) for cell in table.find_all("th")] != HEADERS:
        raise ValueError("unrecognized Midtown release columns")

    issues = {}
    for row in table.select("tr")[1:]:
        cells = [cell.get_text(" ", strip=True) for cell in row.find_all("td")]
        if len(cells) != len(HEADERS):
            raise ValueError("incomplete Midtown release row")
        _, title, shipped, _, category, publisher = cells
        if category != "Comics" or publisher in ("", "Dynamic Forces"):
            continue
        if datetime.strptime(shipped, "%m/%d/%Y").date() != wednesday:
            raise ValueError("unexpected Midtown shipping date")
        # Keep unsuffixed issues and regular A covers. Other suffixes include
        # late variants, subsequent printings, facsimiles and signed copies.
        match = REGULAR.fullmatch(title)
        if match and not re.search(r"\b(?:ptg|reprint|printing|facsimile|signed|variant)\b", title, re.I):
            series, number = match.groups()
            issues.setdefault((series, number), publisher)
    return issues


def is_available():
    return True


def pull_week(weeknumber, year, midweek):
    import requests

    from comicarr.app.common.series_names import dynamic_series_key
    from comicarr.app.search.service import ignored_publisher_check
    from comicarr.app.weekly import locg, queries

    wednesday = date.fromisoformat(midweek)
    today = date.today()
    skip = {
        "status": "failure",
        "source": SOURCE,
        "reason": "no_releases",
        "cause": "No empty current week to fill from Midtown.",
    }
    sunday = today - timedelta(days=(today.weekday() + 1) % 7)
    if wednesday != sunday + timedelta(days=3):
        return skip
    if queries.has_week(weeknumber, year):
        return skip

    with requests.get(
        URL, params={"wdate": wednesday.strftime("%m/%d/%Y")},
        timeout=(5, 15), stream=True, allow_redirects=False,
    ) as response:
        response.raise_for_status()
        if response.status_code != 200:
            raise ValueError("unexpected Midtown response")
        html = bytearray()
        for chunk in response.iter_content(65536):
            html.extend(chunk)
            if len(html) > 2 * 1024 * 1024:
                raise ValueError("oversized Midtown release list")

    # Retail listings have no ComicVine IDs. Comicarr can auto-want by name
    # alone, so leave watchlist matches to the built-in sources.
    library = {row["DynamicComicName"] for row in queries.get_library_comics()}
    pull = []
    for (series, number), publisher in releases(bytes(html), wednesday).items():
        if dynamic_series_key(series) in library or ignored_publisher_check(publisher):
            continue
        pull.append({
            "series": series, "issue": number, "publisher": publisher,
            "shipdate": midweek, "weeknumber": str(int(weeknumber)), "year": str(year),
            "comicid": None, "issueid": None, "annuallink": None,
            "volume": None, "seriesyear": None, "format": "Print",
        })
    if not pull:
        return {**skip, "cause": "Midtown has no eligible regular issues."}
    if queries.has_week(weeknumber, year):
        return skip
    locg.store_week(pull, weeknumber, year)
    return {"status": "success", "source": SOURCE, "count": len(pull), "weeknumber": weeknumber, "year": year}


if __name__ == "__main__":
    if len(sys.argv) != 4 or sys.argv[1] != "--install":
        sys.exit("usage: midtown.py --install FALLBACK_PY DIRECTORY")
    install(Path(sys.argv[2]), Path(sys.argv[3]))
