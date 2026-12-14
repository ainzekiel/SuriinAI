"""Run local ONNX + the text/URL pipeline with a fixed, empty registry.

Usage: python scripts/check-scanner-languages.py OUTPUT.json [--packaged]
"""
import argparse
import csv
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "web-application"))
from lib.scanners.pipeline import RiskPipeline
from lib.scanners.nlp_engine import NLPModel

MODEL = ROOT / "web-application/xlmr_int8_linear_v2_retuned_deploy"


class EmptyRegistry:
    def table(self, name): return self
    def sort(self, key): return self
    def filter(self, *args): return self
    def limit(self, size): return self
    def all_rows(self): return []
    def rows(self): return []


def examples(packaged, case_file):
    if packaged:
        with (MODEL / "validation_examples.csv").open(encoding="utf-8-sig") as source:
            for row in csv.DictReader(source):
                yield row["scam_type"], "packaged", row["language"].title(), row["text"]
    else:
        with (ROOT / case_file).open(encoding="utf-8-sig") as source:
            for row in csv.DictReader(source, delimiter="|"):
                for language in ("English", "Filipino", "Taglish"):
                    yield row["category"], row["split"], language, row[language]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--packaged", action="store_true")
    parser.add_argument("--cases", default="tests/scanner-multilingual-cases.psv")
    args = parser.parse_args()
    model = NLPModel(MODEL)
    scanner = RiskPipeline(EmptyRegistry(), model.predict, ai_threshold=50)
    results = []
    for category, split, language, message in examples(args.packaged, args.cases):
        result = scanner.scan(message)
        results.append(dict(category=category, split=split, language=language, message=message,
                            score=result["final_risk_score"], warning=result["display_status"] != "safe",
                            prediction=result["scam_type"], model_score=result["breakdown"]["layer_3_nlp_score"],
                            model_category=result["nlp_analysis"]["scam_type"]))
    args.output.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
