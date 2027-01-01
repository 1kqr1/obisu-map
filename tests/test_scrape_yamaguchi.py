import sys
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import scrape_yamaguchi


def parse(rows):
    table = [["速度取締り計画(令和8年12月 後半期)"], [], [], *rows]
    pdf = MagicMock()
    pdf.__enter__.return_value.pages = [MagicMock(extract_table=lambda: table)]
    with patch.object(scrape_yamaguchi.pdfplumber, "open", return_value=pdf):
        return scrape_yamaguchi.parse_table(Path("dummy.pdf"))


class PlanDatesTests(unittest.TestCase):
    def test_blank_day_is_listed_without_records(self):
        records, dates = parse([
            ["29日", "火曜日", "その他道路", "防府、", ""],
            ["30日", "水曜日", "国道2号", "", ""],
        ])
        self.assertEqual([r.date for r in records], ["2026-12-29"])
        self.assertEqual(dates, ["2026-12-29", "2026-12-30"])

    def test_pdf_without_any_record_is_not_covered(self):
        self.assertEqual(parse([["30日", "水曜日", "国道2号", "", ""]]), ([], []))


if __name__ == "__main__":
    unittest.main()
