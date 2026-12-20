import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildHookOutput, isFrontendPrompt} from '../src/prompt-router.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FRONTEND_PROMPTS = [
  'arruma o layout dessa tela no mobile',
  'o botão do modal está estourando no React',
  'create a landing page with a strong hero',
  'revisa a acessibilidade do formulário de cadastro',
  'adiciona uma animação de entrada no card',
  'migrate our design tokens to the new palette',
  'the sidebar component overflows on small widths',
  'clona o site https://exemplo.com com o mesmo efeito de scroll',
  'quero lighthouse 100 nessa página',
  'reproduz esse parallax com gsap',
  'grava uma demo em video dessa funcionalidade no desktop',
];

const UNRELATED_PROMPTS = [
  'corrige o bug da migration do postgres',
  'cria um endpoint REST de usuários com paginação no NestJS',
  'roda o docker build e o trivy',
  'formate o código e rode o lint',
  'o teste do form validation no backend falha',
  'escreve o changelog da versão 1.2.0',
  'faz o commit e abre o PR',
  'explain this stack trace from the worker queue',
  'qual a diferença entre uuid v4 e v7 para chave primária',
  '/zanker:use-zanker arruma o layout',
  'usa o zanker para revisar a tela',
  'faz o design da API de pagamentos',
  'abre o projeto no Visual Studio',
  'clone o repositório e roda os testes',
  'melhora a performance da query no postgres',
  'ok',
];

test('the router fires on clear frontend UX/UI prompts', () => {
  for (const prompt of FRONTEND_PROMPTS) assert.equal(isFrontendPrompt(prompt), true, prompt);
});

test('the router stays silent on unrelated, explicit or trivial prompts', () => {
  for (const prompt of UNRELATED_PROMPTS) assert.equal(isFrontendPrompt(prompt), false, prompt);
});

test('the hook output names use-zanker and the UserPromptSubmit event', () => {
  const output = buildHookOutput('arruma o layout dessa tela');
  assert.equal(output.hookSpecificOutput.hookEventName, 'UserPromptSubmit');
  assert.match(output.hookSpecificOutput.additionalContext, /use-zanker/);
  assert.equal(buildHookOutput('roda o docker build'), null);
});

test('the hook script never blocks a prompt, even on malformed input', () => {
  const script = path.join(ROOT, 'scripts', 'prompt-router.sh');
  for (const input of ['not json', '{"prompt":"arruma o layout da tela"}', '{"prompt":"roda o lint"}']) {
    const run = spawnSync('bash', [script], {input, encoding: 'utf8'});
    assert.equal(run.status, 0, input);
  }
  const silent = spawnSync('bash', [script], {input: '{"prompt":"roda o lint"}', encoding: 'utf8'});
  assert.equal(silent.stdout, '');
});
