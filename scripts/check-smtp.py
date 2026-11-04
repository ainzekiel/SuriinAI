"""No-send SMTP readiness check. No MAIL FROM, RCPT TO or DATA commands."""
import argparse
from pathlib import Path
import os
import smtplib
import ssl
import sys
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'web-application'))
from smtp_settings import configure_email, open_smtp


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--connect', action='store_true', help='Verify TLS and SMTP authentication, then QUIT without sending.')
    args = parser.parse_args()
    load_dotenv(ROOT / '.env')
    config = configure_email(os.environ)
    if config['SMTP_CONFIGURATION_ERRORS']:
        print('NOT READY:')
        for error in config['SMTP_CONFIGURATION_ERRORS']: print('- ' + error)
        return 1
    print('Configuration valid. Credentials are not displayed.')
    if args.connect:
        try:
            with open_smtp(config) as smtp:
                code, _ = smtp.noop()
                if code != 250: raise RuntimeError('SMTP NOOP failed')
            print('TLS verification and authentication passed. No email was submitted.')
        except smtplib.SMTPAuthenticationError:
            print('NOT READY: SMTP authentication rejected. Check provider username and app password/API credential.')
            return 1
        except ssl.SSLError:
            print('NOT READY: TLS certificate or security negotiation failed.')
            return 1
        except Exception as error:
            print('NOT READY: connection verification failed (' + type(error).__name__ + ').')
            return 1
    else:
        print('Connection not checked. Use --connect to verify authentication without sending.')
    return 0


if __name__ == '__main__': sys.exit(main())
