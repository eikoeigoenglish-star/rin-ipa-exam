"""Regression checks for offline QA, source-link removal, and safe quiz filtering."""
import csv
import json
import re
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_quality_classification_and_unresolved_report():
    expected = {
        'a1': {'text': 477, 'review': 89, 'reference': 34},
        'sc-a2': {'text': 439, 'review': 41, 'reference': 20},
        'pd-ai-a2': {'text': 230},
    }
    for name, counts in expected.items():
        rows = json.loads((ROOT / f'data/{name}/questions.json').read_text())
        assert Counter(q['qaTier'] for q in rows) == counts
        assert len(rows) == len({q['id'] for q in rows})
        for q in rows:
            if q['qaTier'] == 'reference':
                assert not q['question'] and not q['choices']
            else:
                assert len(q['choices']) == 4
                assert q['correct'] == q['choices']['アイウエ'.index(q['correctLabel'])]
    with (ROOT/'qa/2026-12-15-audit/unresolved_questions.csv').open(encoding='utf-8-sig', newline='') as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == 184
    assert Counter(x['status'] for x in rows) == {'review': 130, 'reference': 54}
    assert any(x['id'] == 'a1-2024a-010' and '表' in x['issue'] for x in rows)


def test_no_quiz_source_links_rendered():
    js = (ROOT/'assets/app.js').read_text()
    assert 'function sourceAnchor(' not in js
    assert 'sourceAnchor(q' not in js
    assert '参照資料：${IS_ORIGINAL_MOCK' not in js
    assert 'canPractice(q)' in js
    for page in ('a1/index.html', 'sc/a2.html'):
        html = (ROOT/page).read_text()
        assert 'id="include-unverified"' in html
        assert 'assets/app.js?v=5.13.0' in html
        assert '出典は各設問に表示します' not in html
    for jsfile in ('assets/sc-vocab.js', 'assets/sc-vocab-guide.js'):
        code = (ROOT/jsfile).read_text()
        assert 'link.href=url' not in code
        assert 'a.href=url;a.target' not in code


def test_quiz_quality_policy_node():
    script = r'''
const fs=require('fs'),vm=require('vm'),assert=require('node:assert/strict');
const input={checked:false};
const ctx={window:{IPA_EXAM_CONFIG:{a1:{}},addEventListener(){}},document:{getElementById:id=>id==='include-unverified'?input:null}};
vm.createContext(ctx);vm.runInContext(fs.readFileSync('assets/app.js','utf8'),ctx);
const can=vm.runInContext('canPractice',ctx);
assert.equal(can({qaTier:'text'}),true);
assert.equal(can({qaTier:'review'}),false);
assert.equal(can({qaTier:'reference'}),false);
input.checked=true;
assert.equal(can({qaTier:'review'}),true);
assert.equal(can({qaTier:'reference'}),false);
'''
    subprocess.run(['node', '-e', script], cwd=ROOT, text=True, capture_output=True, check=True)
