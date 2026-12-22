"""Render project agents from reviewed TOML. Check by default, never replace local edits."""
import argparse
import json
from pathlib import Path
import subprocess
import tomllib

OP = Path(__file__).resolve().parents[1]
READ = 'Read, Glob, Grep'
TOOLS = dict.fromkeys('velma trinity rocket diana leia pepper hermione monica sherlock spock tony natasha peggy nick tars'.split(), READ)
TOOLS.update(dict.fromkeys(['doc', 'gandalf', 'strategy-research', 'c3po'], READ + ', WebSearch, WebFetch'))
TOOLS.update(dict.fromkeys(['r2d2', 'shuri', 'marketing-ops'], READ + ', Edit, Write, Bash'))
TOOLS.update(edna=READ + ', Edit, Write, Bash, WebSearch, WebFetch')
TOOLS['creative-content'] = READ + ', Edit, Write'
TOOLS['advisor'] = READ
TOOLS['scully'] = READ + ', Bash, Write'


def render(path):
    data = tomllib.loads(path.read_text())
    name = path.stem
    if name not in TOOLS or data['name'] != name or data['agents']['enabled'] is not False:
        raise SystemExit(f'Perfil sem política aprovada: {name}')
    tools = TOOLS[name]
    readonly = 'Write' not in tools and 'Edit' not in tools
    if data['sandbox_mode'] != ('read-only' if readonly else 'workspace-write'):
        raise SystemExit(f'Revisar isolamento: {name}')
    if name == 'scully' and data.get('sandbox_workspace_write', {}).get('writable_roots') != [
            '/Users/imated/Desktop/EVAL/Coala One']:
        raise SystemExit('Revisar destino dos relatórios da Scully.')
    deny = 'Agent, Task, Skill, PowerShell, NotebookEdit'
    if 'Bash' not in tools:
        deny += ', Bash'
    if readonly:
        deny += ', Edit, Write'
    elif 'Edit' not in tools:
        deny += ', Edit'
    body = data['developer_instructions'].strip().replace('via Codex CLI', 'via Claude Code')
    if name == 'pepper':
        body = body.replace('Luna atende somente', 'O perfil atende somente')
        body += '\n\nNo Claude Code faça apenas a análise local sanitizada. A exceção operacional acima exige o fluxo segregado autorizado com CLI restrita. Sem esse ambiente, bloqueie a operação e devolva a pendência. Não use terminal, conectores ou outra identidade.'
    if readonly:
        body += '\n\nSomente leitura no Claude Code. Sem terminal, escrita, APIs operacionais ou MCP. Se faltar capacidade, informe o limite. Use pesquisa pública somente se permitida e sem dados internos.'
    else:
        body += '\n\nUse só as ferramentas listadas dentro do escopo aprovado. A disponibilidade de ferramenta não autoriza efeitos externos.'
    desc = json.dumps(data['description'], ensure_ascii=False)
    model = {'advisor': 'model: opus\n', 'scully': 'model: sonnet\neffort: medium\n'}.get(name, '')
    return (f'---\nname: {name}\ndescription: {desc}\n{model}tools: {tools}\ndisallowedTools: {deny}\n'
            f'permissionMode: default\n---\n\n{body}\n').encode()


def sources(op, marketing):
    seen = set()
    for root in (op, marketing):
        folder = root / '.claude/agents'
        for base in (root / '.claude', folder, root / '.codex', root / '.codex/agents'):
            if base.is_symlink():
                raise SystemExit(f'Pasta redirecionada: {base}')
        paths = sorted((root / '.codex/agents').glob('*.toml'))
        if {p.stem for p in folder.glob('*.md')} - {p.stem for p in paths}:
            raise SystemExit('Perfil Claude adicional exige revisão.')
        for path in paths:
            dest = folder / (path.stem + '.md')
            if path.is_symlink() or dest.is_symlink() or path.stem in seen:
                raise SystemExit(f'Conflito: {path.name}')
            seen.add(path.stem)
            yield dest, render(path)
    if seen != set(TOOLS):
        raise SystemExit('Perfis ausentes ou não aprovados.')


def shared(op, marketing):
    # Only the bounded common section is projected into the repository entries.
    heading = '## Coordenação proporcional\n'
    template = (op / 'workspace/AGENTS.md').read_text()
    common = template.split(heading, 1)[1].split('\n\nPara demandas de domínio', 1)[0]
    adapter = (op / 'workspace/CLAUDE.md').read_text().rstrip()
    for root in (op, marketing):
        path = root / 'AGENTS.md'
        if path.is_symlink() or (root / 'CLAUDE.md').is_symlink():
            raise SystemExit('Entrada redirecionada.')
        before, current = path.read_text().split(heading)
        _, after = current.split('\n## ', 1)
        yield path, (before + heading + common + '\n\n## ' + after).encode()
        yield root / 'CLAUDE.md', (adapter + '\n').encode()
    settings = marketing / '.claude/settings.json'
    if settings.is_symlink() or (op / '.claude/settings.json').is_symlink():
        raise SystemExit('Configuração redirecionada.')
    yield settings, (op / '.claude/settings.json').read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('marketing', type=Path)
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    changes = []
    marketing = args.marketing.resolve()
    for dest, data in [*sources(OP, marketing), *shared(OP, marketing)]:
        if dest.exists() and dest.read_bytes() == data:
            continue
        print('Divergência', dest)
        if args.apply and dest.exists():
            root = OP if dest.is_relative_to(OP) else marketing
            rel = dest.relative_to(root)
            old = subprocess.check_output(['git', '-C', root, 'show', f'HEAD:{rel}'])
            if old != dest.read_bytes():
                raise SystemExit('Edição local preservada.')
        changes.append((dest, data))
    if changes and not args.apply:
        raise SystemExit('Revise antes de sincronizar.')
    for dest, data in changes:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    print(len(TOOLS), 'perfis conferidos,', len(changes), 'atualizados.')


if __name__ == '__main__':
    main()
