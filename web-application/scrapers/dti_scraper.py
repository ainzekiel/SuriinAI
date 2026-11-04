"""Collect publicly exposed DTI merchant records and consumer advisories.

Does not enumerate private BNRS records or bypass verification/CAPTCHA.
"""
from .common import collect, sources
import os
from urllib.parse import urlencode


def run(max_pages=20, writer=None, business_names=None):
    registry = sources('DTI_WHITELIST_URLS', ['https://trustmark.dti.gov.ph/obd'])
    warnings = sources('DTI_BLACKLIST_URLS', [
        'https://www.dti.gov.ph/uncategorized/dti-advisories',
        'https://www.dti.gov.ph/dti-osmv-media/dti-dti-osmv-monitoring-enforcement-alert'])
    # BNRS explicitly supports exact-name verification, not random/bulk search.
    names = business_names if business_names is not None else os.getenv('DTI_BUSINESS_NAMES', '').split(';')
    bnrs = ['https://bnrs.dti.gov.ph/search?' + urlencode({'criteria': 'exact', 'keyword': name.strip()})
            for name in names if name.strip()]
    return collect('DTI', [(u, 'E-Commerce') for u in registry] +
                   [(u, 'Registered Business') for u in bnrs], warnings, max_pages, writer)


if __name__ == '__main__':
    import json
    print(json.dumps(run(), indent=2))
