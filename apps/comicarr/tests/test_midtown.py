"""Exercise the installed source and the image's own fallback and storage code offline."""

import importlib.util
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import MagicMock, patch

import requests
from sqlalchemy import create_engine

from comicarr.app import weekly
from comicarr.app.common.series_names import dynamic_series_key
from comicarr.app.core import db, runtime, tables
from comicarr.app.weekly import cv_source, fallback, locg, metron_source, queries


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


midtown = load("midtown", Path(__file__).resolve().parents[1] / "midtown.py")
WEDNESDAY = date(2026, 12, 9)
WEEK = (49, 2026, "2026-12-09")


def listing(*titles):
    header = "<h3>Weekly Release - Ship to Home For December 09, 2026</h3>"
    columns = "<tr><th>#</th><th>Title</th><th>Release Date</th><th>Price</th><th>Category</th><th>Manufacturer</th></tr>"
    rows = "".join(
        f"<tr><td>{i}</td><td>{title}</td><td>12/9/2026</td><td>$1</td><td>Comics</td><td>Press</td></tr>"
        for i, title in enumerate(titles, 1)
    )
    return f"{header}<table><thead>{columns}</thead><tbody>{rows}</tbody></table>".encode()


class MidtownTest(unittest.TestCase):
    def test_image_preserves_built_in_priority(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            midtown.install(Path(fallback.__file__), root)
            with patch.object(weekly, "__path__", [tmp, *weekly.__path__]):
                installed = load("comicarr.app.weekly.test_fallback", root / "fallback.py")
            self.addCleanup(sys.modules.pop, "comicarr.app.weekly.midtown", None)
            self.addCleanup(delattr, weekly, "midtown")
            self.assertEqual(installed.SOURCES, (metron_source, cv_source, weekly.midtown))
            with patch.object(metron_source, "is_available", return_value=False), \
                    patch.object(cv_source, "is_available", return_value=True), \
                    patch.object(cv_source, "pull_week", return_value={"status": "success", "source": "comicvine"}), \
                    patch.object(weekly.midtown, "pull_week") as last:
                self.assertEqual(installed.pull_week(*WEEK)["source"], "comicvine")
                last.assert_not_called()

    def test_unknown_image_keeps_original_source(self):
        with tempfile.TemporaryDirectory() as tmp:
            original = Path(tmp) / "original.py"
            original.write_text("SOURCES = (new_source,)\n")
            midtown.install(original, Path(tmp))
            self.assertEqual((Path(tmp) / "fallback.py").read_bytes(), original.read_bytes())

    def test_only_regular_issues_once(self):
        html = listing(
            "Shore #3", "Shore #3 Cover A Regular Artist Cover", "Shore #3 Cover B Variant",
            "Night #1 (One Shot) Cover A Regular Artist Cover", "Gone #4 Cover A 2nd Ptg",
            "Echo #1 Facsimile Edition", "Reprint #2", "Cards", "Notes #4 Cover A Regular Signed",
        )
        self.assertEqual(midtown.releases(html, WEDNESDAY), {("Shore", "3"): "Press", ("Night", "1"): "Press"})
        for value in (b"Graphic Novels", b"Collectibles"):
            self.assertFalse(midtown.releases(html.replace(b">Comics<", b">" + value + b"<"), WEDNESDAY))
        self.assertFalse(midtown.releases(html.replace(b">Press<", b">Dynamic Forces<"), WEDNESDAY))

    def test_reject_wrong_week_changed_format_and_truncation(self):
        html = listing("Shore #1")
        for data in (html[:100], html.replace(b"December 09", b"December 16"), html.replace(b"12/9", b"12/8"),
                     html.replace(b"Title", b"Product"), html.replace(b"<td>$1</td>", b"")):
            with self.subTest(data=data[-65:]), self.assertRaises(ValueError):
                midtown.releases(data, WEDNESDAY)


class StorageTest(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        tables.metadata.create_all(engine, tables=[tables.weekly])
        self.enterContext(patch.object(db, "_engine", engine))
        self.enterContext(patch.object(runtime.current(), "config", MagicMock(IGNORED_PUBLISHERS=["Hidden"])))
        self.enterContext(patch.object(queries, "get_library_comics", return_value=[
            {"DynamicComicName": dynamic_series_key("Tracked")}
        ]))
        clock = self.enterContext(patch.object(midtown, "date", wraps=date))
        clock.today.return_value = date(2026, 12, 6)  # Sunday
        self.get = self.enterContext(patch.object(requests, "get"))
        self.response = self.get.return_value.__enter__.return_value
        self.response.status_code = 200
        html = listing("North #7", "Shore #2", "Tracked #1", "West #3").replace(b">Press<", b">Hidden<", 1)
        self.response.iter_content.return_value = [html[:100], html[100:]]

    def test_current_week_only_then_native_source_takes_over(self):
        for other in ((48, 2026, "2026-12-02"), (50, 2026, "2026-12-16")):
            self.assertEqual(midtown.pull_week(*other)["status"], "failure")
        self.get.assert_not_called()
        self.assertEqual(midtown.pull_week(*WEEK)["count"], 2)
        rows = queries.get_weekly_releases(*WEEK[:2])
        self.assertEqual([r["COMIC"] for r in rows], ["Shore", "West"])
        for row in rows:
            self.assertEqual(row["STATUS"], "Skipped")
            self.assertIsNone(row["ComicID"])
            self.assertIsNone(row["IssueID"])
        locg.store_week([{
            "series": "Shore", "issue": "2", "publisher": "Press", "shipdate": WEEK[2],
            "comicid": "123", "issueid": "456", "year": "2026", "weeknumber": "49",
            "volume": None, "seriesyear": "2026", "annuallink": None, "format": None,
        }], *WEEK[:2])
        self.assertEqual(midtown.pull_week(*WEEK)["status"], "failure")
        self.get.assert_called_once()
        self.assertEqual([r["IssueID"] for r in queries.get_weekly_releases(*WEEK[:2])], ["456"])

    def test_never_claim_success_for_empty_or_bad_responses(self):
        self.response.iter_content.return_value = [listing("Tracked #4")]
        self.assertEqual(midtown.pull_week(*WEEK)["status"], "failure")
        for data in (b"invalid", b"x" * (2 * 1024 * 1024 + 1)):
            self.response.iter_content.return_value = [data]
            with self.assertRaises(ValueError):
                midtown.pull_week(*WEEK)
        self.assertFalse(queries.has_week(*WEEK[:2]))

    def test_saved_while_fetching(self):
        with patch.object(queries, "has_week", side_effect=[False, True]):
            self.assertEqual(midtown.pull_week(*WEEK)["status"], "failure")
        self.assertFalse(queries.has_week(*WEEK[:2]))
