"""Collect official SEC lending/financing/capital-market lists and advisories."""
from .common import collect, sources


def run(max_pages=20, writer=None):
    lending = sources('SEC_WHITELIST_URLS', [
        'https://www.sec.gov.ph/lending-companies-and-financing-companies-2/list-of-recorded-online-lending-platforms/',
        'https://www.sec.gov.ph/lending-companies-and-financing-companies-2/list-of-lending-companies-2/'])
    financing = sources('SEC_FINANCING_URLS', [
        'https://www.sec.gov.ph/lending-companies-and-financing-companies-2/list-of-financing-companies/'])
    capital = sources('SEC_CAPITAL_MARKET_URLS', [
        'https://eramp.sec.gov.ph/capital-market-participants'])
    advisories = sources('SEC_BLACKLIST_URLS', [
        'https://www.sec.gov.ph/investors-education-and-information/advisories',
        'https://appointment.sec.gov.ph/investors-education-and-information/advisories/'])
    return collect('SEC', [(u, 'Lending') for u in lending] + [(u, 'Financing') for u in financing] +
                   [(u, 'Capital Market') for u in capital], advisories, max_pages, writer)


if __name__ == '__main__':
    import json
    print(json.dumps(run(), indent=2))
