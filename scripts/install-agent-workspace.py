"""Instalador local da governança. Sem --apply, somente verifica o plano."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import stat
import tempfile
import tomllib
import sys
from dataclasses import dataclass

sys.dont_write_bytecode = True
from sync_claude_agents import shared, sources

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('workspace', type=Path)
parser.add_argument('marketing', type=Path)
parser.add_argument('--apply', action='store_true')
parser.add_argument('--adopt', action='store_true', help='Migrar a instalação inicial após verificar igualdade')
reconciliation = parser.add_mutually_exclusive_group()
reconciliation.add_argument('--preview-reconciliation', action='store_true', help='Emitir JSON para revisão das divergências locais')
reconciliation.add_argument('--reconcile', type=Path, help='Usar JSON revisado para reconciliar somente os arquivos nele indicados')
args = parser.parse_args()
if args.preview_reconciliation and args.apply:
    parser.error('--preview-reconciliation é somente leitura')
if args.adopt and (args.preview_reconciliation or args.reconcile):
    parser.error('--adopt é exclusivo da instalação inicial')
op = Path(__file__).resolve().parents[1]
marketing = args.marketing.resolve()
for entry, expected in shared(Path(__file__).resolve().parents[1], marketing):
    if entry.read_bytes() != expected:
        raise SystemExit(f'Entrada divergente: {entry}')
workspace = args.workspace.resolve()
storage = workspace / '.koala-governanca'
state = storage / 'manifest.json'
for path in (storage, state, workspace / '.claude', workspace / '.claude/agents', workspace / '.codex', workspace / '.codex/agents', workspace / '.agents'):
    if path.is_symlink():
        raise SystemExit(f'Diretório ou manifesto redirecionado: {path}')
previous_data = state.read_bytes() if state.exists() else None
previous = json.loads(previous_data) if previous_data is not None else {}
files = {}
bundle = {}

def digest(content):
    return hashlib.sha256(content).hexdigest()


@dataclass(frozen=True)
class Entry:
    kind: str
    value: bytes | str | None = None
    mode: int = 0o600


def snapshot(path):
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError:
        return Entry('absent')
    if stat.S_ISLNK(mode):
        return Entry('symlink', str(path.readlink()))
    if not stat.S_ISREG(mode):
        raise OSError(f'Tipo de arquivo inesperado: {path}')
    return Entry('file', path.read_bytes(), stat.S_IMODE(mode))


def unique_keys(pairs):
    result = dict(pairs)
    if len(pairs) != len(result):
        raise ValueError('Chave duplicada no plano de reconciliação.')
    return result

def include(root, path, target):
    source = root / path
    if source.is_symlink() or not source.resolve().is_relative_to(root) or not source.is_file():
        raise SystemExit(f'Fonte inválida: {source}')
    bundle[target] = source.read_bytes()

for root, label in ((op, 'Coala-OP'), (marketing, 'Marketing')):
    include(root, 'AGENTS.md', label + '/AGENTS.md')
    for profile in sorted((root / '.codex/agents').glob('*.toml')):
        data = tomllib.loads(profile.read_text())
        name = '.codex/agents/' + profile.name
        if profile.is_symlink() or name in files or profile.stem != data['name'] or data['agents']['enabled'] is not False:
            raise SystemExit(f'Perfil inválido ou duplicado: {name}')
        files[name] = profile.read_bytes()
if len(files) < 25 or '.codex/agents/advisor.toml' not in files:
    raise SystemExit('Conjunto incompleto de perfis.')
for dest, rendered in sources(op, marketing):
    if dest.read_bytes() != rendered:
        raise SystemExit(f'Execute sync_claude_agents.py após revisão: {dest.name}')
    files['.claude/agents/' + dest.name] = rendered
claude_link = workspace / '.claude/skills'
claude_target = '../.agents/skills'
if claude_link.is_symlink() or claude_link.exists():
    if not claude_link.is_symlink() or str(claude_link.readlink()) != claude_target:
        raise SystemExit('Skills Claude locais preservadas.')
claude_link_before = snapshot(claude_link)
files['CLAUDE.md'] = (op / 'workspace/CLAUDE.md').read_bytes()
settings_key = '.claude/settings.json'
settings_file = workspace / settings_key
if settings_file.is_symlink():
    raise SystemExit('Configuração Claude redirecionada.')
settings = json.loads((op / settings_key).read_bytes())
if settings != json.loads((marketing / settings_key).read_bytes()) or set(settings) != {
        '$schema', 'model', 'availableModels', 'enforceAvailableModels', 'env'}:
    raise SystemExit('Configurações de projeto Claude incompatíveis.')
if (settings['model'] != 'sonnet' or settings['availableModels'] != ['sonnet', 'haiku', 'opus']
        or settings['enforceAvailableModels'] is not True or settings['env'] != {
            'CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS': '3', 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH': '1',
            'CLAUDE_CODE_DISABLE_BACKGROUND_TASKS': '1', 'CLAUDE_CODE_FORK_SUBAGENT': '0'}):
    raise SystemExit('Política Claude não aprovada.')
local = json.loads(settings_file.read_bytes()) if settings_file.exists() else {}
managed = previous.get('files', {})
if settings_key not in managed and any(k in local and local[k] != v for k, v in settings.items() if k != 'env'):
    raise SystemExit('Configuração Claude local preservada.')
env = local.get('env', {})
if settings_key not in managed and any(k in env and env[k] != v for k, v in settings['env'].items()):
    raise SystemExit('Ambiente Claude local preservado.')
merged = {**local, **settings, 'env': {**env, **settings['env']}}
files[settings_key] = (json.dumps(merged, indent=2, ensure_ascii=False) + '\n').encode()
for path in (op / '.agents/skills').rglob('*'):
    if path.is_symlink():
        raise SystemExit(f'Link inesperado: {path}')
    if path.is_file() and path.name != '.DS_Store':
        rel = str(path.relative_to(op))
        include(op, rel, 'Coala-OP/' + rel)
required = ('coala-error-triage', 'coala-security-audit', 'coala-security-supply-chain',
            'coala-impacto', 'coala-recrutamento', 'coala-reposicao', 'inteligencia-comercial', 'metas-faturamento')
for name in required:
    if not bundle.get(f'Coala-OP/.agents/skills/{name}/SKILL.md'):
        raise SystemExit(f'Skill ausente ou vazia: {name}')
for name in ('coala-error-triage', 'coala-security-audit', 'coala-security-supply-chain'):
    policy = bundle[f'Coala-OP/.agents/skills/{name}/agents/openai.yaml']
    if (b'allow_implicit_invocation: false' not in policy or
            b'disable-model-invocation: true' not in bundle[f'Coala-OP/.agents/skills/{name}/SKILL.md'].split(b'---', 2)[1]):
        raise SystemExit('Skill sensível sem política explícita.')
guides = ['nemo-routing', 'agent-names', 'agent-skills', 'development-technology',
          'development-technology-work-record', 'natasha-schedule-agent', 'operational-department',
          'pepper-payment-operations', 'financial-agent-cli-pilot', 'investigation-harness',
          'map-usage', 'flows/dp-time-recording', 'flows/financial-inbox']
for guide in guides:
    path = 'docs/engineering/' + guide + '.md'
    include(op, path, 'Coala-OP/' + path)
for path in (op / 'docs/engineering/governanca').glob('*.md'):
    rel = str(path.relative_to(op))
    include(op, rel, 'Coala-OP/' + rel)
version = digest(json.dumps({k: digest(v) for k, v in bundle.items()}, sort_keys=True).encode())[:16]
release = storage / version
prefix = '.koala-governanca/' + version
template = (op / 'workspace/AGENTS.md').read_text()
original = template
installed = template
for guide in ('nemo-routing.md', 'governanca/evolucao-agentes.md'):
    reference = 'Coala-OP/docs/engineering/' + guide
    original = original.replace(reference, op.name + '/docs/engineering/' + guide)
    installed = installed.replace(reference, prefix + '/' + reference)
original = original.replace('A governança está nos repositórios Coala-OP e Coala | Marketing.',
                            f'A versão local de governança está em {op.name} e {marketing.name}.')
installed = installed.replace('A governança está nos repositórios Coala-OP e Coala | Marketing.',
                              f'Use os guias instalados em {prefix}/Coala-OP e {prefix}/Marketing. Para dados, memória, scripts, mapas e código use o repositório alvo atualizado.')
files['AGENTS.md'] = installed.encode()
files['.codex/config.toml'] = b"""model = "gpt-6.2-sol"
model_reasoning_effort = "high"

[agents]
enabled = true
max_concurrent_threads_per_session = 3
default_subagent_model = "gpt-6-sol"
default_subagent_reasoning_effort = "medium"
"""
link = workspace / '.agents/skills'
target = '../' + prefix + '/Coala-OP/.agents/skills'
manifest = dict(files={key: digest(value) for key, value in files.items()}, target=target)
manifest_data = json.dumps(manifest, sort_keys=True, indent=2).encode()
if previous.keys() and previous['files'].keys() - files.keys():
    raise SystemExit('Remoção de perfil exige revisão manual.')
if release.is_symlink():
    raise SystemExit('Destino de versão redirecionado.')
if release.exists():
    if any(p.is_symlink() for p in release.rglob('*')) or {str(p.relative_to(release)): p.read_bytes() for p in release.rglob('*') if p.is_file()} != bundle:
        raise SystemExit('Conteúdo instalado divergente.')
changes = {}
divergences = {}
for key, content in files.items():
    dest = workspace / key
    before = snapshot(dest)
    if before.kind == 'symlink':
        raise SystemExit(f'Link inesperado: {key}')
    if before.kind == 'file':
        current = before.value
        if current == content:
            continue
        if digest(current) != previous.get('files', {}).get(key):
            initial_settings = key not in managed and (key == settings_key or (key == 'CLAUDE.md' and current == b'@AGENTS.md\n'))
            initial_adoption = args.adopt and not previous and key == 'AGENTS.md' and current == original.encode()
            if not (initial_settings or initial_adoption):
                if not (args.preview_reconciliation or args.reconcile):
                    raise SystemExit(f'Edição local preservada: {key}')
                divergences[key] = {'before': digest(current), 'after': digest(content)}
    changes[key] = (before, Entry('file', content))
if link.is_symlink():
    if str(link.readlink()) not in (target, previous.get('target')):
        if not (args.adopt and not previous and link.resolve() == op / '.agents/skills'):
            raise SystemExit('Link de skills divergente.')
elif link.exists():
    raise SystemExit('Diretório de skills já existe.')
link_before = snapshot(link)
if args.preview_reconciliation or args.reconcile:
    if previous_data is None or not divergences:
        raise SystemExit('Reconciliação exige um manifesto anterior e divergências locais.')
    plan = {
        'workspace': str(workspace),
        'previous_manifest': digest(previous_data),
        'next_manifest': digest(manifest_data),
        'files': divergences,
    }
    if args.preview_reconciliation:
        print(json.dumps(plan, sort_keys=True, indent=2))
        raise SystemExit(0)
    try:
        approved = json.loads(args.reconcile.read_text(), object_pairs_hook=unique_keys)
    except (OSError, ValueError) as error:
        raise SystemExit(f'Plano de reconciliação inválido: {error}')
    if approved != plan:
        raise SystemExit('Plano incompatível com a raiz, os manifestos ou os arquivos revisados.')
print(version, len(changes), 'arquivos a instalar ou atualizar')
if not args.apply:
    raise SystemExit(0)
storage.mkdir(mode=0o700, exist_ok=True)
if not release.exists():
    with tempfile.TemporaryDirectory(dir=storage) as temp:
        candidate = Path(temp) / 'bundle'
        for key, content in bundle.items():
            dest = candidate / key
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(content)
        candidate.rename(release)

def put(dest, entry):
    if entry.kind == 'absent':
        dest.unlink()
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent, ignore_cleanup_errors=True) as temp:
        staged = Path(temp) / 'entry'
        if entry.kind == 'symlink':
            staged.symlink_to(entry.value)
        else:
            staged.write_bytes(entry.value)
            staged.chmod(entry.mode)
        os.replace(staged, dest)


def backup_installation():
    backup = Path(tempfile.mkdtemp(dir=storage, prefix='reconciliation-'))
    entries = {}
    for key, (before, after) in changes.items():
        data = {'kind': before.kind, 'mode': before.mode}
        if before.kind == 'file':
            saved = backup / 'files' / key
            put(saved, Entry('file', before.value))
            if saved.read_bytes() != before.value:
                raise OSError(f'Cópia de segurança divergente: {key}')
            data['sha256'] = digest(before.value)
        if before.kind == 'symlink':
            data['target'] = before.value
        if after.kind == 'file':
            data['installed_sha256'] = digest(after.value)
        if after.kind == 'symlink':
            data['installed_target'] = after.value
        entries[key] = data
    put(backup / 'restore.json', Entry('file', json.dumps({'workspace': str(workspace), 'review': approved, 'entries': entries}, indent=2).encode()))
    return backup


if link_before != Entry('symlink', target):
    changes[str(link.relative_to(workspace))] = (link_before, Entry('symlink', target))
if claude_link_before != Entry('symlink', claude_target):
    changes[str(claude_link.relative_to(workspace))] = (claude_link_before, Entry('symlink', claude_target))
if previous != manifest or args.reconcile:
    state_before = snapshot(state)
    if state_before.value != previous_data:
        raise SystemExit('O manifesto mudou durante a conferência.')
    changes[str(state.relative_to(workspace))] = (state_before, Entry('file', manifest_data))

backup = backup_installation() if args.reconcile else None
if backup:
    print('Cópia de reversão:', backup, flush=True)
applied = []
try:
    for key, (before, after) in changes.items():
        dest = workspace / key
        if backup and snapshot(dest) != before:
            raise OSError(f'Arquivo mudou durante a reconciliação: {key}')
        put(dest, after)
        applied.append(key)
    if backup and any(snapshot(workspace / key) != changes[key][1] for key in applied):
        raise OSError('A verificação após a aplicação falhou.')
except OSError as error:
    if not backup:
        raise
    if any(snapshot(workspace / key) != changes[key][1] for key in applied):
        raise SystemExit(f'Alteração concorrente impede reversão automática. Cópia em {backup}.') from error
    try:
        for key in reversed(applied):
            put(workspace / key, changes[key][0])
        if any(snapshot(workspace / key) != changes[key][0] for key in applied):
            raise OSError('A verificação da reversão falhou.')
    except OSError as rollback_error:
        raise SystemExit(f'Reversão incompleta: {rollback_error}. Cópia em {backup}.') from error
    raise SystemExit(f'Reconciliação revertida: {error}. Cópia em {backup}.') from error
