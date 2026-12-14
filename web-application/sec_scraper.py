"""Compatibility entry point for the official SEC collector."""
from scrapers.sec_scraper import run
def sync_sec_watchlist():
    return run()
if __name__ == '__main__':
    import json
    print(json.dumps(run(), indent=2))
