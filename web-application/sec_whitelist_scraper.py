"""Compatibility entry point; SEC lists now share the official collector."""
from scrapers.sec_scraper import run
if __name__ == '__main__':
    import json
    print(json.dumps(run(), indent=2))
