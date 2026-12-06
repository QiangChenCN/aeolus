# -*- coding: utf-8 -*-
"""x-scope fail-closed 回归：缺失/非法/空集合都不能退回全量可见。"""
import asyncio
import json

from starlette.requests import Request

from compute_api import main


def _request(headers=None):
    scope = {
        'type': 'http',
        'asgi': {'version': '3.0'},
        'http_version': '1.1',
        'method': 'GET',
        'scheme': 'http',
        'path': '/api/standard/achievement',
        'raw_path': b'/api/standard/achievement',
        'root_path': '',
        'query_string': b'team=__all__',
        'headers': [
            (k.lower().encode(), str(v).encode())
            for k, v in (headers or {}).items()
        ],
        'client': ('127.0.0.1', 12345),
        'server': ('testserver', 80),
    }

    async def receive():
        return {'type': 'http.request', 'body': b'', 'more_body': False}

    return Request(scope, receive)


def test_parse_scope_strict():
    assert main._parse_scope(None) is None
    assert main._parse_scope('') is None
    assert main._parse_scope('  ') is None
    assert main._parse_scope('*') == '*'
    assert main._parse_scope(' * ') == '*'
    assert main._parse_scope('["101", 102]') == ['101', '102']
    assert main._parse_scope('[]') is None
    assert main._parse_scope('not-json') is None
    assert main._parse_scope('{"team":"101"}') is None
    assert main._parse_scope('["101", null]') is None
    assert main._parse_scope('[true]') is None


def test_gateway_handler_none_scope_is_empty_not_all():
    h = main._GatewayHandler(None, 'u')
    assert h._visible_ids() == set()
    assert h._scoped_universe([('101', 'A'), ('102', 'B')]) == []


def test_catch_all_denies_missing_or_invalid_scope():
    for headers in ({}, {'x-scope': 'not-json'}, {'x-scope': '[]'}):
        resp = asyncio.run(main._namespace_catch_all(_request(headers)))
        assert resp.status_code == 403
        body = json.loads(resp.body)
        assert body['code'] == 'DATA_SCOPE_DENIED'
