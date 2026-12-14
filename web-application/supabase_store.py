"""Flask record repository backed by the local @supabase/supabase-js service.

Application rows keep their presentation fields; reads use 20-row keyset pages.
The bridge secret and service credential never appear in HTML or browser bundles.
"""
import json
import os
from pathlib import Path
from dotenv import load_dotenv
from datetime import datetime, timezone
from urllib.request import Request, urlopen
from urllib.error import HTTPError, URLError

load_dotenv(Path(__file__).resolve().parents[1] / '.env')


class BridgeUnavailableError(RuntimeError):
    """Backend service/configuration failures are not invalid user sessions."""


class InvalidTokenError(Exception):
    pass


def operation(payload):
    from flask import g, has_request_context
    if has_request_context() and getattr(g, 'user_uid', None):
        payload = dict(payload, verifiedActor=g.user_uid)
    secret = os.environ.get('SUPABASE_BRIDGE_SECRET')
    if not secret:
        raise BridgeUnavailableError('SUPABASE_BRIDGE_SECRET is required')
    request = Request('http://127.0.0.1:' + os.environ.get('SUPABASE_BRIDGE_PORT', '8787') + '/operation',
                      data=json.dumps(payload, default=lambda v: v.isoformat() if isinstance(v, datetime) else str(v)).encode(),
                      headers={'Content-Type': 'application/json', 'X-Bridge-Secret': secret})
    try:
        with urlopen(request, timeout=30) as response:
            return json.load(response)['data']
    except HTTPError as error:
        message = json.load(error).get('error', 'Supabase operation failed')
        if payload.get('operation') == 'verify':
            if error.code == 401:
                raise InvalidTokenError(message) from error
            raise BridgeUnavailableError('Authentication service is unavailable') from error
        raise RuntimeError(message) from error
    except (URLError, TimeoutError, ConnectionError) as error:
        raise BridgeUnavailableError('The private Supabase bridge is not running or reachable') from error


def verify_access_token(token):
    return operation({'operation': 'verify', 'token': token})


def delete_auth_user(user_id):
    return operation({'operation': 'delete_user', 'id': user_id})


class Row:
    def __init__(self, data, record_id=None):
        self._data = data
        self.id = (data or {}).get('id', record_id)
        self.exists = data is not None

    def to_dict(self):
        return self._data.copy() if self.exists else None


class Record:
    def __init__(self, table, record_id):
        self.table = table
        self.id = record_id

    def get(self):
        return Row(operation({'operation': 'get', 'table': self.table, 'id': self.id}), self.id)

    def update(self, data):
        return operation({'operation': 'patch', 'table': self.table, 'id': self.id, 'data': data})

    def create_once(self, data):
        """Atomically create a notification without overwriting an existing read flag."""
        return operation({'operation': 'create_notification_once', 'table': self.table, 'id': self.id, 'data': data})

    def upsert(self, data, merge=False):
        if merge and self.get().exists:
            return self.update(data)
        return operation({'operation': 'upsert', 'table': self.table, 'id': self.id, 'data': data})

    def delete(self):
        return operation({'operation': 'delete', 'table': self.table, 'id': self.id})


class Query:
    def __init__(self, table, **spec):
        self.table_name = table
        self.spec = {'table': table, **spec}

    def _with(self, **kwargs):
        spec = {**self.spec, **kwargs}
        return Query(spec.pop('table'), **spec)

    def filter(self, key, op, value):
        return self._with(filters=[*self.spec.get('filters', []), [key, op, value]])

    def sort(self, key, direction='ASCENDING'):
        return self._with(order=[key, direction])

    def limit(self, value):
        return self._with(limit=min(20, max(1, int(value))))

    def after(self, row):
        key = self.spec.get('order', ['id'])[0]
        return self._with(cursor={'id': row.id, 'value': row.to_dict().get(key)})

    def record(self, record_id):
        return Record(self.table_name, record_id)

    def rows(self):
        return [Row(data) for data in operation({'operation': 'select', **self.spec})]

    def all_rows(self):
        if 'limit' in self.spec:
            yield from self.rows()
            return
        query = self._with(limit=20)
        while True:
            page = query.rows()
            yield from page
            if len(page) < 20:
                return
            query = query.after(page[-1])

    def count(self):
        return operation({'operation': 'count', **self.spec})

    def insert(self, data):
        result = operation({'operation': 'insert', 'table': self.table_name, 'data': data})
        return Record(self.table_name, result['id'])


class Store:
    def table(self, name):
        return Query(name)


def get_db():
    return Store()
