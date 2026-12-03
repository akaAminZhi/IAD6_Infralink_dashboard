from __future__ import annotations

import json
from pathlib import Path

from scripts.etl import neta_report_revisions as revisions


PUBLISHED = {'report_stage': 'formal', 'formal_ready': True, 'temporary_cleaned': True,
             'primary_expected': ['Report-01.pdf', 'Report-03.pdf'],
             'expected': ['Report-01.pdf', 'Report-03 Update.pdf', 'Updates only.pdf']}


def source(tmp_path: Path, entry: dict, files=('Report-01.pdf', 'Report-03 Update.pdf', 'Updates only.pdf')) -> Path:
    root = tmp_path / 'neta_reports'
    for name in files:
        (root / 'EQ-1').mkdir(parents=True, exist_ok=True)
        (root / 'EQ-1' / name).write_bytes(b'%PDF')
    root.mkdir(parents=True, exist_ok=True)
    (root / 'neta_lifecycle.json').write_text(
        json.dumps({'version': 1, 'devices': {'EQ-1': entry}}), encoding='utf-8')
    return root


def effective(root: Path, value: str | None) -> str | None:
    records = [{'equipment_id': 'eq-1', 'neta_test_report': value},
               {'equipment_id': 'EQ-2', 'neta_test_report': value}]
    result = revisions.apply_report_revisions(records, revisions.load_report_revisions(root))
    assert records[0]['neta_test_report'] == value  # cached inputs stay unchanged
    assert result[1]['neta_test_report'] == value  # other equipment keeps its JC2 value
    return result[0]['neta_test_report']


def test_replaced_attachments_drop_and_later_attachments_stay(tmp_path):
    root = source(tmp_path, PUBLISHED)
    assert effective(root, 'Report-01.pdf; REPORT-03.pdf; Posted Later.pdf') == (
        'Report-01.pdf; Posted Later.pdf; Report-03 Update.pdf; Updates only.pdf')
    # A published revision supplies the names even when JC2 lists none.
    assert effective(root, None) == 'Report-01.pdf; Report-03 Update.pdf; Updates only.pdf'


def test_only_published_files_count(tmp_path):
    root = source(tmp_path, PUBLISHED, files=('Report-01.pdf',))
    assert effective(root, 'Report-01.pdf; Report-03.pdf') == 'Report-01.pdf'
    empty = source(tmp_path / 'empty', PUBLISHED, files=())
    assert effective(empty, 'Report-01.pdf; Report-03.pdf') == 'Report-01.pdf; Report-03.pdf'


def test_unpublished_revision_keeps_jc2_value(tmp_path):
    for change in ({'temporary_cleaned': False}, {'formal_ready': False}, {'report_stage': 'temporary'}):
        root = source(tmp_path / str(len(change)) / next(iter(change)), {**PUBLISHED, **change})
        assert effective(root, 'Report-01.pdf; Report-03.pdf') == 'Report-01.pdf; Report-03.pdf'
    legacy = {key: value for key, value in PUBLISHED.items() if key != 'primary_expected'}
    assert effective(source(tmp_path / 'legacy', legacy), 'Report-03.pdf') == 'Report-03.pdf'
    assert revisions.load_report_revisions(tmp_path / 'missing') == {}
