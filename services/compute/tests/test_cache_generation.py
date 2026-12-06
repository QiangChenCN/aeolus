# -*- coding: utf-8 -*-
"""Python 结果缓存按 Nest 共享 generation 失效的回归测试。"""
import json
import os

from analytics.core import cache  # noqa: E402


def _write_generation(path, state, mtime_ns):
    path.write_text(json.dumps(state), encoding='utf-8')
    os.utime(path, ns=(mtime_ns, mtime_ns))


def test_result_cache_misses_when_team_generation_changes(tmp_path):
    cache.clear_results()
    old_file = cache._GEN_FILE
    gen_file = tmp_path / 'cache-generation.json'
    cache._GEN_FILE = str(gen_file)
    try:
        _write_generation(gen_file, {'global': 0, 'teams': {}}, 1_000_000_000)
        cache.put_result('m', 't', '2026-12-05', None, 'cache', {'v': 1})
        assert cache.get_result('m', 't', '2026-12-05', None, 'cache')['v'] == 1

        _write_generation(
            gen_file,
            {'global': 0, 'teams': {'t:2026-12-05': 1}},
            2_000_000_000,
        )
        assert cache.get_result('m', 't', '2026-12-05', None, 'cache') is None

        cache.put_result('m', 't', '2026-12-05', None, 'cache', {'v': 2})
        assert cache.get_result('m', 't', '2026-12-05', None, 'cache')['v'] == 2
    finally:
        cache._GEN_FILE = old_file
        cache.clear_results()


def test_result_cache_misses_when_global_generation_changes(tmp_path):
    cache.clear_results()
    old_file = cache._GEN_FILE
    gen_file = tmp_path / 'cache-generation.json'
    cache._GEN_FILE = str(gen_file)
    try:
        _write_generation(gen_file, {'global': 0, 'teams': {}}, 1_000_000_000)
        cache.put_result('m', 't', '2026-12-05', None, 'cache', {'v': 1})

        _write_generation(gen_file, {'global': 1, 'teams': {}}, 2_000_000_000)
        assert cache.get_result('m', 't', '2026-12-05', None, 'cache') is None
    finally:
        cache._GEN_FILE = old_file
        cache.clear_results()
