"""SC音声学習: 教材の対応関係・相対パス・保存キーの静的検査。"""
import json
import re
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parent.parent
AUDIO = ROOT / 'data/sc-audio'
FIELDS = ['暗号・PKI', '認証・認可', 'ネットワーク', '攻撃手法・脆弱性',
          'セキュア設計・開発', '監視・インシデント対応', 'ガバナンス', 'IT基礎・周辺技術']


def manifest():
    return json.loads((AUDIO / 'manifest.json').read_text(encoding='utf-8'))


def test_eight_fields_with_two_parts_in_playback_order():
    fields = manifest()['fields']
    assert [f['name'] for f in fields] == FIELDS
    assert [f['id'] for f in fields] == [f'{n:02}' for n in range(1, 9)]
    for field in fields:
        assert [(p['id'], p['label']) for p in field['parts']] == [
            (f"SC{field['id']}-1", '前半'), (f"SC{field['id']}-2", '後半')]
        for part in field['parts']:
            assert part['file'] == f"{part['id']}.m4a"
            assert part['durationSec'] > 0


def test_manifest_and_files_match_one_to_one():
    listed = [p['file'] for f in manifest()['fields'] for p in f['parts']]
    actual = [p.name for p in AUDIO.glob('*.m4a')]
    assert len(listed) == 16
    assert sorted(listed) == sorted(actual)
    for path in AUDIO.glob('*.m4a'):
        assert path.read_bytes()[4:8] == b'ftyp', path.name


def test_portal_keeps_existing_sc_tiles_and_adds_audio():
    portal = (ROOT / 'index.html').read_text(encoding='utf-8')
    order = ['sc/a2.html', 'sc/b.html', 'sc/vocab.html', 'sc/vocab-guide.html', 'sc/audio.html', 'pd/data-ai/a2.html']
    positions = [portal.index(f'href="{href}"') for href in order]
    assert positions == sorted(positions)
    assert '<strong>SC音声学習</strong><small>8分野・前半／後半の音声教材</small>' in portal


def test_page_uses_relative_paths_only():
    page = (ROOT / 'sc/audio.html').read_text(encoding='utf-8')
    script = (ROOT / 'assets/sc-audio.js').read_text(encoding='utf-8')
    for text in (page, script):
        assert '="/' not in text and '"/rin-ipa-exam' not in text and 'http' not in text.replace('HTTP', '').replace('http-', '')
    assert 'const DATA_DIR = "../data/sc-audio/"' in script
    assert (ROOT / 'sc' / unquote('../data/sc-audio/manifest.json')).is_file()


def test_storage_key_is_separate_from_existing_modules():
    script = (ROOT / 'assets/sc-audio.js').read_text(encoding='utf-8')
    key = 'ipa-sc-audio-progress-v1'
    assert f'"{key}"' in script
    assert 'localStorage.clear' not in script and 'removeItem' not in script
    for other in (ROOT / 'assets').glob('*.js'):
        if other.name != 'sc-audio.js':
            assert key not in other.read_text(encoding='utf-8'), other.name


def test_all_playback_controls_are_inside_the_player():
    page = (ROOT / 'sc/audio.html').read_text(encoding='utf-8')
    assert '再生設定' not in page
    player = page[page.index('id="player"'):page.index('</body>')]
    for control in ('back-button', 'play-button', 'forward-button', 'speed-button', 'loop-switch', 'auto-switch', 'seek',
                    'volume-button', 'volume'):
        assert page.count(f'id="{control}"') == 1 and f'id="{control}"' in player
    assert re.findall(r'data-rate="([\d.]+)"', player) == ['0.75', '1', '1.25', '1.5', '1.75', '2']
