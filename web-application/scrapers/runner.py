"""CLI suitable for cron: python -m scrapers.runner --sources SEC DTI."""
import argparse
import json
from . import sec_scraper, dti_scraper


def run_sources(selected=('SEC', 'DTI'), max_pages=20):
    return [({'SEC': sec_scraper, 'DTI': dti_scraper}[source]).run(max_pages=max_pages) for source in selected]


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--sources', nargs='+', choices=['SEC', 'DTI'], default=['SEC', 'DTI'])
    parser.add_argument('--max-pages', type=int, choices=range(1, 101), default=20)
    args = parser.parse_args()
    results = run_sources(args.sources, args.max_pages)
    print(json.dumps(results, indent=2))
    raise SystemExit(1 if any(r['status'] in ('failed', 'partial') for r in results) else 0)
