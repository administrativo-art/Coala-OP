"""Exercise workspace reconciliation without writing to a real workspace."""

import argparse
import hashlib
import json
from pathlib import Path
import stat
import subprocess
import sys
import tempfile


parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('marketing', type=Path)
marketing = parser.parse_args().marketing.resolve()
scripts = Path(__file__).resolve().parent
installer = scripts / 'install-agent-workspace.py'
checker = scripts / 'check-agent-workspace.py'


def run(*args, success=True):
    result = subprocess.run([sys.executable, *map(str, args)], capture_output=True, text=True)
    assert (result.returncode == 0) == success, result.stdout + result.stderr
    return result.stdout if success else result.stderr


def as_json(path, data):
    path.write_text(json.dumps(data, sort_keys=True))


with tempfile.TemporaryDirectory(prefix='coala-reconciliation-test-') as work:
    root = Path(work) / 'workspace'
    root.mkdir()
    manifest = root / '.koala-governanca/manifest.json'
    files = ('AGENTS.md', '.codex/agents/scully.toml', '.claude/agents/scully.md')
    run(installer, root, marketing, '--apply')
    prior = json.loads(manifest.read_text())
    for key in files[1:]:
        del prior['files'][key]
    as_json(manifest, prior)
    for key in files:
        destination = root / key
        with destination.open('ab') as handle:
            handle.write(b'\n# Divergencia sintetica revisada.\n')
        destination.chmod(0o640)
    (root / 'CLAUDE.md').unlink()
    unrelated = root / 'preferencia-local.txt'
    unrelated.write_text('preservar')
    observed = (*files, str(manifest.relative_to(root)))
    before = {key: ((root / key).read_bytes(), stat.S_IMODE((root / key).stat().st_mode)) for key in observed}
    plan = json.loads(run(installer, root, marketing, '--preview-reconciliation'))
    assert set(plan['files']) == set(files)
    assert 'Edição local preservada' in run(installer, root, marketing, '--apply', success=False)
    review = Path(work) / 'review.json'
    as_json(review, plan)
    run(installer, root, marketing, '--reconcile', review)

    bad = Path(work) / 'wrong-review.json'
    for change in ({'workspace': str(Path(work) / 'outra-raiz')}, {'next_manifest': '0'*64},
                   {'files': {**plan['files'], 'CLAUDE.md': plan['files'][files[0]]}}):
        as_json(bad, {**plan, **change})
        assert 'Plano incompatível' in run(installer, root, marketing, '--reconcile', bad, '--apply', success=False)
    payload = review.read_text()
    bad.write_text(payload[:-1] + ',"workspace":"outro"}')
    assert 'Chave duplicada' in run(installer, root, marketing, '--reconcile', bad, '--apply', success=False)
    (root / files[0]).write_bytes(before[files[0]][0] + '\nEdição posterior.'.encode())
    assert 'Plano incompatível' in run(installer, root, marketing, '--reconcile', review, '--apply', success=False)
    (root / files[0]).write_bytes(before[files[0]][0])

    # Simulate a filesystem error after both profiles and the missing adapter were written.
    fault = '''
import os, runpy, sys
from pathlib import Path
script, root, *arguments = sys.argv[1:]
sys.path.insert(0, str(Path(script).parent))
sys.argv = [script, root, *arguments]
replace = os.replace
def fail_once(source, dest):
    if Path(dest) == Path(root).resolve() / 'AGENTS.md':
        raise OSError('Falha sintética de gravação do AGENTS.md.')
    return replace(source, dest)
os.replace = fail_once
runpy.run_path(script, run_name='__main__')
'''
    assert 'Reconciliação revertida' in run('-c', fault, installer, root, marketing, '--reconcile', review, '--apply', success=False)
    for key, (content, mode) in before.items():
        assert (root / key).read_bytes() == content and stat.S_IMODE((root / key).stat().st_mode) == mode, key
    assert not (root / 'CLAUDE.md').exists()
    assert unrelated.read_text() == 'preservar'

    done = run(installer, root, marketing, '--reconcile', review, '--apply')
    backup = Path(next(line.removeprefix('Cópia de reversão: ') for line in done.splitlines() if line.startswith('Cópia de reversão: ')))
    assert stat.S_IMODE(backup.stat().st_mode) == 0o700
    restore = json.loads((backup / 'restore.json').read_text())
    for key, (content, mode) in before.items():
        assert (backup / 'files' / key).read_bytes() == content
        assert restore['entries'][key]['sha256'] == hashlib.sha256(content).hexdigest()
        assert restore['entries'][key]['mode'] == mode
    assert restore['entries']['CLAUDE.md']['kind'] == 'absent'
    assert unrelated.read_text() == 'preservar'
    assert '26 perfis sincronizados' in run(checker, root, marketing)
    assert ' 0 arquivos' in run(installer, root, marketing, '--apply')

print('Reconciliação: divergências exatas, planos inválidos, backup, modo, ausência, reversão e reexecução conferidos.')
