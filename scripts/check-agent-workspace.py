"""Compare the installed workspace with both selected governance checkouts (Python 3.11+)."""
import argparse
import hashlib
import json
from pathlib import Path
import tomllib
import sys

sys.dont_write_bytecode = True
from sync_claude_agents import shared, sources

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("workspace", type=Path)
parser.add_argument("marketing", type=Path)
args = parser.parse_args()
workspace = args.workspace.resolve()
marketing = args.marketing.resolve()
for entry, expected in shared(Path(__file__).resolve().parents[1], marketing):
    if entry.read_bytes() != expected:
        raise SystemExit(f'Entrada divergente: {entry}')
op = Path(__file__).resolve().parents[1]
issues = []
profiles = {}
for root in (op, marketing, workspace):
    config = tomllib.loads((root / ".codex/config.toml").read_text())
    agents = config["agents"]
    if agents["max_concurrent_threads_per_session"] != 3 or agents["enabled"] is not True:
        issues.append(f"{root.name}: concorrência")
    expected = ('gpt-6.2-sol', 'high') if root == workspace else ('gpt-6-sol', 'medium')
    if (config.get('model'), config.get('model_reasoning_effort')) != expected:
        issues.append(f'{root.name}: modelo principal')
    if (agents.get('default_subagent_model'), agents.get('default_subagent_reasoning_effort')) != ('gpt-6-sol', 'medium'):
        issues.append(f'{root.name}: padrão de subagentes')
    instructions = (root / "AGENTS.md").read_text()
    global_file = Path.home() / ".codex/AGENTS.md"
    global_size = global_file.stat().st_size if global_file.exists() else 0
    if len(instructions.encode()) + global_size + 2 > 32768:
        issues.append(f"{root.name}: orçamento de instruções")
    if root == workspace:
        continue
    for profile in (root / ".codex/agents").glob("*.toml"):
        data = tomllib.loads(profile.read_text())
        if data["name"] != profile.stem or profile.name in profiles:
            issues.append(f"Identidade duplicada ou inválida: {profile.name}")
        if data["agents"]["enabled"] is not False or not data["description"] or not data["developer_instructions"]:
            issues.append(f"Perfil incompleto ou com delegação: {profile.name}")
        profiles[profile.name] = profile.read_bytes()

installed = {p.name: p.read_bytes() for p in (workspace / ".codex/agents").glob("*.toml")}
for name in sorted(profiles.keys() | installed.keys()):
    if profiles.get(name) != installed.get(name):
        issues.append(f"Perfil divergente: {name}")

template = (op / "workspace/AGENTS.md").read_text()
actual = (workspace / "AGENTS.md").read_text()
state = workspace / '.koala-governanca/manifest.json'
if state.exists():
    manifest = json.loads(state.read_text())
    link = workspace / '.agents/skills'
    if not link.is_symlink() or str(link.readlink()) != manifest['target']:
        issues.append('Link incorreto')
    for name, expected in manifest['files'].items():
        if hashlib.sha256((workspace / name).read_bytes()).hexdigest() != expected:
            issues.append('Arquivo modificado: ' + name)
    source = op / '.agents/skills'
    for path in source.rglob('*'):
        if path.is_file() and path.name != '.DS_Store':
            if (link / path.relative_to(source)).read_bytes() != path.read_bytes():
                issues.append('Skill divergente: ' + path.name)
else:
    normalized = actual.replace(op.name, "Coala-OP").replace(marketing.name, "Coala | Marketing")
    normalized = normalized.replace("A versão local de governança está em", "A governança está nos repositórios")
    if template != normalized:
        issues.append("AGENTS.md instalado diverge do modelo")
    if not (workspace / ".agents/skills").samefile(op / ".agents/skills"):
        issues.append("Skills do workspace fora da fonte selecionada")
if len(profiles) < 25 or len(list((op / '.agents/skills').glob('*/SKILL.md'))) < 8:
    issues.append('Inventário incompleto')
advisor = tomllib.loads(profiles.get("advisor.toml", b"").decode())
if ("astra" not in advisor.get("model", "") or advisor.get("model_reasoning_effort") != "medium"
        or advisor.get("sandbox_mode") != "read-only"):
    issues.append("Conferir modelo, esforço e isolamento do Advisor no Codex")
advisor_path = workspace / ".claude/agents/advisor.md"
frontmatter = advisor_path.read_text().split("---", 2) if advisor_path.is_file() else []
claude_advisor = frontmatter[1].splitlines() if len(frontmatter) == 3 and not frontmatter[0] else []
if "model: opus" not in claude_advisor or "tools: Read, Glob, Grep" not in claude_advisor:
    issues.append("Conferir modelo e ferramentas do Advisor no Claude Code")
for alias in (op / ".claude/skills").iterdir():
    if not alias.samefile(op / ".agents/skills" / alias.name):
        issues.append(f"Alias divergente: {alias.name}")
for dest, data in sources(op, marketing):
    if dest.read_bytes() != data or (workspace / '.claude/agents' / dest.name).read_bytes() != data:
        issues.append(f'Claude divergente: {dest.name}')
if {p.stem for p in (workspace / '.claude/agents').glob('*.md')} != {Path(n).stem for n in profiles}:
    issues.append('Inventário Claude divergente')
if (workspace / 'CLAUDE.md').read_bytes() != (op / 'workspace/CLAUDE.md').read_bytes():
    issues.append('Entrada Claude divergente')
for root in (op, marketing, workspace):
    if (root / 'CLAUDE.md').read_text().splitlines().count('@AGENTS.md') != 1:
        issues.append('Importação Claude inválida')
    cfg = json.loads((root / '.claude/settings.json').read_bytes())
    for k, v in json.loads((op / '.claude/settings.json').read_bytes()).items():
        if (k == 'env' and not v.items() <= cfg[k].items()) or (k != 'env' and cfg[k] != v):
            issues.append('Política Claude divergente: ' + k)
for root in (op, workspace):
    for entry in (op / '.agents/skills').glob('*/SKILL.md'):
        alias = root / '.claude/skills' / entry.parent.name / 'SKILL.md'
        if not alias.samefile(root / '.agents/skills' / entry.parent.name / 'SKILL.md'):
            issues.append(f'Skill Claude divergente: {alias}')
if issues:
    raise SystemExit("\n".join(issues))
print(f"{len(profiles)} perfis sincronizados. Instruções, limites e aliases conferidos.")
