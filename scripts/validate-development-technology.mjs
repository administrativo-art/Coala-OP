import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const roles = ['doc', 'edna', 'gandalf', 'r2d2', 'rocket', 'shuri', 'trinity', 'velma'];
const financialRoles = ['diana', 'hermione', 'leia', 'monica', 'pepper', 'sherlock', 'spock', 'tony'];
const rhRoles = ['natasha', 'peggy'];
const operationalRoles = ['c3po'];
const departmentHeads = ['nick', 'tars'];
const reviewers = new Set(['doc', 'gandalf', 'rocket', 'trinity', 'velma']);
// Revisores que consultam fontes externas (requisitos e normas oficiais).
const webReviewers = new Set(['doc', 'gandalf']);

function read(path) {
  return readFileSync(path, 'utf8');
}

function tomlValue(source, key) {
  const match = source.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, 'm'));
  assert.ok(match, `Chave TOML ausente: ${key}`);
  return match[1].trim();
}

function projectFiles(directory, extension) {
  return readdirSync(directory)
    .filter((entry) => entry.endsWith(extension))
    .map((entry) => entry.slice(0, -extension.length))
    .sort();
}

assert.deepEqual(
  projectFiles('.codex/agents', '.toml'),
  [...roles, ...financialRoles, ...rhRoles, ...operationalRoles, ...departmentHeads, 'advisor', 'scully'].sort(),
  'Os perfis Codex de desenvolvimento, financeiro, marketing, RH e Operacional devem coincidir',
);
assert.deepEqual(projectFiles('.claude/agents', '.md'), projectFiles('.codex/agents', '.toml'), 'Perfis Claude e Codex devem coincidir');

const advisor = read('.codex/agents/advisor.toml');
assert.equal(tomlValue(advisor, 'name'), '"advisor"');
assert.match(tomlValue(advisor, 'model'), /^"gpt-[0-9]+(?:\.[0-9]+)?-astra"$/);
assert.equal(tomlValue(advisor, 'model_reasoning_effort'), '"medium"');
assert.equal(tomlValue(advisor, 'sandbox_mode'), '"read-only"');
assert.match(advisor, /\[agents\]\s*enabled\s*=\s*false/m);
assert.equal(tomlValue(advisor, 'apps'), 'false');
assert.equal(tomlValue(advisor, 'request_permissions_tool'), 'false');
const advisorClaude = read('.claude/agents/advisor.md').split('---')[1];
assert.match(advisorClaude, /^name: advisor$/m);
assert.match(advisorClaude, /^model: opus$/m);
assert.match(advisorClaude, /^tools: Read, Glob, Grep$/m);
assert.match(advisorClaude, /^disallowedTools: Agent, Task, Skill, PowerShell, NotebookEdit, Bash, Edit, Write$/m);

const scully = read('.codex/agents/scully.toml');
assert.equal(tomlValue(scully, 'name'), '"scully"');
assert.equal(tomlValue(scully, 'model'), '"gpt-6-sol"');
assert.equal(tomlValue(scully, 'model_reasoning_effort'), '"medium"');
assert.equal(tomlValue(scully, 'sandbox_mode'), '"workspace-write"');
assert.match(scully, /\[agents\]\s*enabled\s*=\s*false/m);
assert.equal(tomlValue(scully, 'writable_roots'), '["/Users/imated/Desktop/EVAL/Coala One"]');
const scullyClaude = read('.claude/agents/scully.md').split('---')[1];
assert.match(scullyClaude, /^model: sonnet$/m);
assert.match(scullyClaude, /^effort: medium$/m);
assert.match(scullyClaude, /^tools: Read, Glob, Grep, Bash, Write$/m);
assert.match(scullyClaude, /^disallowedTools: Agent, Task, Skill, PowerShell, NotebookEdit, Edit$/m);

const codex = read('.codex/config.toml');
assert.equal(tomlValue(codex, 'model'), '"gpt-6-sol"');
assert.equal(tomlValue(codex, 'default_subagent_model'), '"gpt-6-sol"');
assert.equal(tomlValue(codex, 'max_concurrent_threads_per_session'), '3');
assert.match(codex, /\[agents\]\s*enabled\s*=\s*true/m);

const claude = JSON.parse(read('.claude/settings.json'));
assert.equal(claude.model, 'sonnet');
assert.deepEqual([...claude.availableModels].sort(), ['haiku', 'opus', 'sonnet']);
assert.equal(claude.enforceAvailableModels, true);
assert.equal(claude.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS, '3');
assert.equal(claude.env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH, '1');
assert.equal(claude.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS, '1');
assert.equal(claude.env.CLAUDE_CODE_FORK_SUBAGENT, '0');
assert.match(read('CLAUDE.md'), /^@AGENTS\.md$/m);

for (const role of roles) {
  const codexAgent = read(join('.codex/agents', `${role}.toml`));
  assert.equal(tomlValue(codexAgent, 'name'), `"${role}"`);
  assert.match(codexAgent, /\[agents\]\s*enabled\s*=\s*false/m);
  assert.doesNotMatch(codexAgent, /^model\s*=/m, `${role}: modelo deve ser escolhido por tarefa`);
  assert.match(codexAgent, /Não delegue nem invoque outros agentes\./);
  if (reviewers.has(role)) {
    assert.equal(tomlValue(codexAgent, 'sandbox_mode'), '"read-only"');
  }

  const claudeAgent = read(join('.claude/agents', `${role}.md`));
  const frontmatter = claudeAgent.match(/^---\n([\s\S]*?)\n---\n/);
  assert.ok(frontmatter, `${role}: frontmatter Claude ausente`);
  assert.match(frontmatter[1], new RegExp(`^name: ${role}$`, 'm'));
  const toolLine = frontmatter[1].match(/^tools: (.+)$/m);
  assert.ok(toolLine, `${role}: ferramentas Claude ausentes`);
  const tools = toolLine[1].split(',').map((tool) => tool.trim());
  assert.ok(!tools.includes('Agent'), `${role}: delegação não permitida`);
  if (reviewers.has(role)) {
    assert.deepEqual(tools, ['Read', 'Glob', 'Grep', ...(webReviewers.has(role) ? ['WebSearch', 'WebFetch'] : [])]);
  }
  assert.match(claudeAgent, /Não delegue nem invoque outros agentes\./);
}
assert.match(read('.claude/agents/doc.md'), /Nunca declare o sistema legalmente conforme/);
assert.match(read('.codex/agents/doc.toml'), /Nunca declare o sistema legalmente conforme/);

for (const role of financialRoles) {
  const codexAgent = read(join('.codex/agents', `${role}.toml`));
  assert.equal(tomlValue(codexAgent, 'name'), `"${role}"`);
  assert.ok(tomlValue(codexAgent, 'description').startsWith('"'), `${role}: descrição ausente`);
  assert.equal(tomlValue(codexAgent, 'sandbox_mode'), '"read-only"');
  assert.match(codexAgent, /^developer_instructions\s*=\s*"""[\s\S]+"""/m);
  if (role === 'pepper') {
    assert.equal(tomlValue(codexAgent, 'model'), '"gpt-6-luna"');
    assert.equal(tomlValue(codexAgent, 'model_reasoning_effort'), '"high"');
    assert.match(codexAgent, /\[agents\]\s*enabled\s*=\s*false/m);
    assert.match(codexAgent, /Não delegue nem invoque outros agentes\./);
    assert.match(codexAgent, /não contorne validações da CLI/);
    assert.match(codexAgent, /a aprovação final no Inter pertence ao usuário/);
  } else {
    assert.doesNotMatch(codexAgent, /^model\s*=/m, `${role}: modelo deve ser escolhido por tarefa`);
  }
}

for (const role of rhRoles) {
  const codexAgent = read(join('.codex/agents', `${role}.toml`));
  assert.equal(tomlValue(codexAgent, 'name'), `"${role}"`);
  assert.equal(tomlValue(codexAgent, 'sandbox_mode'), '"read-only"');
  assert.match(codexAgent, /^developer_instructions\s*=\s*"""[\s\S]+"""/m);
  assert.match(codexAgent, /Não delegue nem invoque outros agentes\./);
  if (role === 'peggy') {
    assert.ok(codexAgent.includes('.agents/skills/coala-recrutamento/SKILL.md'));
    assert.doesNotMatch(codexAgent, /natasha:/);
  } else {
    assert.match(codexAgent, /natasha:generate/);
    assert.match(codexAgent, /natasha:collect-team/);
    assert.match(codexAgent, /natasha:collect-availability/);
    assert.match(codexAgent, /natasha:collect-shift-definitions/);
    assert.match(codexAgent, /natasha:prepare-positions/);
    assert.match(codexAgent, /ready_for_confirmation/);
    assert.match(codexAgent, /search_limit/);
  }
  assert.match(codexAgent, /\[agents\]\s*enabled\s*=\s*false/m);
  assert.doesNotMatch(codexAgent, /^model\s*=/m, `${role}: modelo deve ser escolhido por tarefa`);
}

for (const role of departmentHeads) {
  const codexAgent = read(join('.codex/agents', `${role}.toml`));
  assert.equal(tomlValue(codexAgent, 'name'), `"${role}"`);
  assert.equal(tomlValue(codexAgent, 'sandbox_mode'), '"read-only"');
  assert.match(codexAgent, /\[agents\]\s*enabled\s*=\s*false/m);
  assert.match(codexAgent, /Não delegue nem invoque outros agentes\./);
  assert.doesNotMatch(codexAgent, /^model\s*=/m, `${role}: modelo deve ser escolhido por tarefa`);
}

for (const role of operationalRoles) {
  const agent = read(join('.codex/agents', `${role}.toml`));
  assert.equal(tomlValue(agent, 'name'), `"${role}"`);
  assert.equal(tomlValue(agent, 'sandbox_mode'), '"read-only"');
  assert.match(agent, /^developer_instructions\s*=\s*"""[\s\S]+"""/m);
  assert.match(agent, /\[agents\]\s*enabled\s*=\s*false/m);
  assert.match(agent, /Não delegue nem invoque outros agentes\./);
  assert.doesNotMatch(agent, /^model(?:_reasoning_effort)?\s*=/m, `${role}: herdar modelo e esforço do projeto`);
}
const operationalGuide = 'docs/engineering/operational-department.md';
read(operationalGuide);
assert.ok(read('docs/engineering/agent-names.md').includes('C-3PO'));
assert.ok(read('docs/engineering/nemo-routing.md').includes(`](${operationalGuide.replace('docs/engineering/', '')})`));
assert.ok(read('workspace/AGENTS.md').includes(operationalGuide));

for (const role of [...financialRoles, ...departmentHeads]) {
  const profile = read(join('.codex/agents', role + '.toml'));
  assert.match(profile, /\[agents\]\s*enabled\s*=\s*false/m);
  assert.match(profile, /Não delegue nem invoque outros agentes/);
}

console.log('Perfis Codex e Claude válidos, incluindo Advisor e Scully. Validação estática sem prova de carregamento nativo.');
