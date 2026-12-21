#!/usr/bin/env node
/**
 * Checks that every lecture-type lesson of a course carries what the printed
 * НМК documents (конспект лекцій, пакет СРС) need, so the generator never has
 * to guess. A topic is a lecture in one group and self-study in another, so
 * every lesson carries everything, whatever its delivery.
 *
 * Frontmatter of a lesson:
 *   goal:        the aim, one sentence («Ознайомитися з …»)
 *   plan:        2–5 items of the lecture plan, formal wording
 *   planSections: per plan item, how many consecutive main `##` sections it
 *                covers; the numbers add up to the main sections
 *   selfCheck1, selfCheck2, selfCheck3: the questions for self-control by
 *                level, two each, each ending with «?» — середній
 *                (репродуктивний), достатній (конструктивно-варіативний),
 *                високий (творчий) рівень, as in the labs
 * Body:
 *   ## Завдання для самостійної роботи — an optional lead paragraph, then
 *   `### Середній рівень (репродуктивний)` with 2 numbered tasks,
 *   `### Достатній рівень (конструктивно-варіативний)` with 2 and
 *   `### Високий рівень (творчий)` with 1; it is what the self-study package
 *   prints for a topic that this group hears as a lecture
 *
 * Main sections are the `##` sections of the body except the ones only the
 * site shows (the tail): Real World, Career Spotlight, resources, cheat sheet,
 * mini project, quiz, summary, practical task(s), and the self-study tasks;
 * in the self-study lessons of ПМЗІ also «Що потрібно опанувати», «Контрольні
 * запитання», «Критерії оцінювання», «Рекомендовані джерела».
 * Inside main sections a table needs its caption paragraph «Таблиця N — …»
 * above it, and a list or a table needs a blank line before it.
 *
 * Usage: node scripts/check-nmk-content.mjs [course] [file ...]
 */

import { readFileSync, readdirSync, existsSync } from 'fs';
import { dirname, join, relative } from 'path';
import { fileURLToPath } from 'url';

import { parseFrontmatter } from './lib/frontmatter.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

export const TAIL_HEADING = /^(🏢|💼|🔗|📋|🎯|🔧|Real World|Career Spotlight|Корисні ресурси|Cheat Sheet|Міні-проект|Тест для самоперевірки|Підсумок|Практичне завдання|Завдання для самостійної роботи|(Практичні завдання|Що потрібно опанувати|Контрольні запитання|Критерії оцінювання|Рекомендовані джерела)\s*$)/;
export const TASKS_HEADING = 'Завдання для самостійної роботи';

/** The levels of questions and tasks, as the labs name them */
export const LEVELS = [
  'Середній рівень (репродуктивний)',
  'Достатній рівень (конструктивно-варіативний)',
  'Високий рівень (творчий)'
];
const TASKS_PER_LEVEL = [2, 2, 1];

/** The `###` level parts of the tasks section: { level, items, text } */
export function taskLevels(text) {
  const parts = text.split(/^### (.+?)\s*$/m);
  const result = [];
  for (let i = 1; i < parts.length; i += 2) {
    result.push({ level: parts[i], text: parts[i + 1].trim(), items: parts[i + 1].split('\n').filter(l => /^\d+\.\s+\S/.test(l)).length });
  }
  return result;
}

/** The `##` sections of a body: [{ heading, text }], code fences respected */
export function sections(body) {
  const result = [];
  let current = null;
  let fence = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && line.match(/^## (.+?)\s*$/);
    if (heading) {
      current = { heading: heading[1], lines: [] };
      result.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return result.map(s => ({ heading: s.heading, text: s.lines.join('\n') }));
}

export const mainSections = body => sections(body).filter(s => !TAIL_HEADING.test(s.heading.trim()));

/** Markup problems of one main section: missing blank lines, uncaptioned tables */
function markupProblems(section) {
  const problems = [];
  const lines = section.text.split('\n');
  let fence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    if (fence) continue;
    const prev = i > 0 ? lines[i - 1] : '';
    const isList = /^\s*([-*+]|\d+[.)])\s+\S/.test(line);
    const prevIsList = /^\s*([-*+]|\d+[.)])\s+\S/.test(prev) || /^\s{2,}\S/.test(prev);
    if (isList && prev.trim() !== '' && !prevIsList) {
      problems.push(`«${section.heading}»: no blank line before the list «${line.trim().slice(0, 40)}»`);
    }
    const isTableStart = /^\s*\|/.test(line) && !/^\s*\|/.test(prev);
    if (isTableStart) {
      if (prev.trim() !== '') problems.push(`«${section.heading}»: no blank line before a table`);
      const caption = [...lines.slice(0, i)].reverse().find(l => l.trim() !== '');
      if (!caption || !/^Таблиця \d+ — \S/.test(caption.trim())) {
        problems.push(`«${section.heading}»: table without a caption «Таблиця N — …» above it`);
      }
    }
  }
  return problems;
}

export function checkLesson(path) {
  const { data, body } = parseFrontmatter(readFileSync(path, 'utf8'));
  const problems = [];
  const list = key => Array.isArray(data[key]) ? data[key] : null;

  if (typeof data.goal !== 'string' || data.goal.length < 20) problems.push('goal: missing or too short');
  else if (!/[.]$/.test(data.goal)) problems.push('goal: must end with a full stop');

  const plan = list('plan');
  const planSections = list('planSections')?.map(Number);
  const main = mainSections(body);
  if (!plan || plan.length < 2 || plan.length > 5) problems.push(`plan: needs 2–5 items, has ${plan?.length ?? 0}`);
  if (!planSections || planSections.length !== plan?.length) problems.push('planSections: one number per plan item');
  else if (planSections.some(n => !Number.isInteger(n) || n < 1)) problems.push('planSections: positive integers only');
  else if (planSections.reduce((a, b) => a + b, 0) !== main.length) {
    problems.push(`planSections add up to ${planSections.reduce((a, b) => a + b, 0)}, main sections: ${main.length}`);
  }

  LEVELS.forEach((level, i) => {
    const key = `selfCheck${i + 1}`;
    const questions = list(key);
    if (!questions || questions.length !== 2) problems.push(`${key} (${level}): needs 2 questions, has ${questions?.length ?? 0}`);
    else if (questions.some(q => !q.trim().endsWith('?'))) problems.push(`${key}: every question ends with «?»`);
  });
  if (data.selfCheck !== undefined) problems.push('selfCheck: replaced by selfCheck1–3 (by level)');

  for (const key of ['goal', 'plan', 'selfCheck1', 'selfCheck2', 'selfCheck3']) {
    const values = [].concat(data[key] ?? []);
    if (values.some(v => /"/.test(v))) problems.push(`${key}: use «…» quotes, not "…" (the frontmatter parsers do not unescape)`);
  }

  const tasks = sections(body).find(s => s.heading.trim() === TASKS_HEADING);
  if (!tasks) problems.push(`no «## ${TASKS_HEADING}» section`);
  else {
    const levels = taskLevels(tasks.text);
    const found = levels.map(l => l.level);
    if (found.join('|') !== LEVELS.join('|')) problems.push(`«${TASKS_HEADING}»: needs ### ${LEVELS.join(', ### ')} in this order, has ${found.join(', ') || 'none'}`);
    else levels.forEach((l, i) => {
      if (l.items !== TASKS_PER_LEVEL[i]) problems.push(`«${TASKS_HEADING}», ${l.level}: needs ${TASKS_PER_LEVEL[i]} numbered tasks, has ${l.items}`);
    });
  }

  for (const section of main) problems.push(...markupProblems(section));
  return problems;
}

/** The lecture-type lessons of a course */
export function lectureLessons(course) {
  const courseDir = join(ROOT_DIR, 'content', 'uk', course);
  const files = [];
  for (const module of readdirSync(courseDir).filter(d => /^\d+-module$/.test(d)).sort()) {
    for (const name of readdirSync(join(courseDir, module)).filter(n => n.endsWith('.md')).sort()) {
      const path = join(courseDir, module, name);
      const { data } = parseFrontmatter(readFileSync(path, 'utf8'));
      if (data.type === 'lecture' || data.type === 'self-study') files.push(path);
    }
  }
  return files;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [course = '01-operating-systems', ...only] = process.argv.slice(2);
  const files = only.length ? only.map(f => join(ROOT_DIR, f)) : lectureLessons(course);
  let failed = 0;
  for (const path of files) {
    if (!existsSync(path)) { console.error(`[error] ${path} not found`); failed++; continue; }
    const problems = checkLesson(path);
    if (problems.length) {
      failed++;
      console.log(`[fail] ${relative(ROOT_DIR, path)}`);
      for (const p of problems) console.log(`       ${p}`);
    }
  }
  console.log(`${files.length - failed}/${files.length} lessons ready`);
  process.exit(failed ? 1 : 0);
}
