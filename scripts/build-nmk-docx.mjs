#!/usr/bin/env node
/**
 * Builds the НМК documents of one group in the form of the samples of the
 * cycle commission (data/nmk/example/):
 *
 *   lectures — «КОНСПЕКТ ЛЕКЦІЙ»: every topic of section 5 of the work
 *              programme as «Лекція N. Тема», with its aim, plan, text,
 *              questions for self-control and sources;
 *   srs      — «ПАКЕТ МЕТОДИЧНОГО ЗАБЕЗПЕЧЕННЯ САМОСТІЙНОЇ РОБОТИ СТУДЕНТІВ»:
 *              every topic of section 7 as «СРС № N».
 *
 * What a group studies, and how, comes from its work programme
 * (scripts/packages/<course>.themes.json, extracted from the РНП): the topics
 * of each section, their titles and literature. The text is the lesson of the
 * topic (content/uk/<course>/_programs.json maps topics to lessons), cut to its
 * main sections: the site-only tail (Real World, cheat sheet, quiz…) is left
 * out. The aim, plan and questions are the lesson's frontmatter
 * (scripts/check-nmk-content.mjs says what a lesson must carry).
 *
 * A topic of section 7 that the group also hears as a lecture (in the
 * programme it has hours in both sections) is not printed twice: its self-study
 * part points to the lecture and gives the self-study tasks of the lesson.
 *
 * Usage:
 *   node scripts/build-nmk-docx.mjs <course> <program> <lectures|srs>
 *   node scripts/build-nmk-docx.mjs 01-operating-systems pz-24 lectures
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

import { convert, sourceDateEpoch } from './lib/docx.mjs';
import { parseFrontmatter } from './lib/frontmatter.mjs';
import {
  LAYOUT, PAGE_BREAK, applyTemplateSection, buildWithPages, contentsPage, literatureSection,
  raw, reversePage, titlePage
} from './lib/package.mjs';
import { TASKS_HEADING, checkLesson, mainSections, sections } from './check-nmk-content.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const CONTENT_DIR = join(ROOT_DIR, 'content', 'uk');
const PACKAGES_DIR = join(__dirname, 'packages');
const OUTPUT_DIR = join(ROOT_DIR, 'public', 'packages');
const TEMPLATE_PATH = join(__dirname, 'templates', 'nmk-template.docx');
const FILTER_PATH = join(__dirname, 'templates', 'lab-filter.lua');

const SUBJECT_MAP = { '01-operating-systems': 'os', '02-software-security-methods': 'pmzi' };
const SUBJECT_NAMES = { os: 'ОС', pmzi: 'ПМЗІ' };

const KINDS = {
  lectures: {
    title: 'КОНСПЕКТ ЛЕКЦІЙ',
    phrase: 'Конспект лекцій',
    file: 'Конспект_лекцій',
    table: 'lecture',
    contents: 'Перелік лекцій',
    headers: ['Лекція', 'Назва теми лекції', 'Сторінка']
  },
  srs: {
    title: ['ПАКЕТ МЕТОДИЧНОГО ЗАБЕЗПЕЧЕННЯ', 'САМОСТІЙНОЇ РОБОТИ СТУДЕНТІВ'],
    phrase: 'Пакет методичного забезпечення самостійної роботи студентів',
    file: 'Пакет_СРС',
    table: 'self-study',
    contents: 'Перелік методичних матеріалів для СРС',
    headers: ['СРС', 'Назва теми', 'Сторінка']
  }
};

// Sections whose heading means nothing on paper: their text stays, the
// heading goes
const UNPRINTED_HEADINGS = /^(Hook|Захоплюючий вступ)$/;

const RECOMMENDATION =
  'при вивченні теми дотримуватися плану, що наданий. Для закріплення матеріалу відповісти на питання самоконтролю.';
const PART_RECOMMENDATION =
  'теоретичний матеріал теми опрацювати за конспектом лекцій і джерелами, дотримуючись плану; виконати завдання для самостійної роботи; для закріплення матеріалу відповісти на питання самоконтролю.';

// --- lessons ---------------------------------------------------------------

/** Lessons of a group by topic: { "1.1": { key, path, delivery } } */
function lessonsByTopic(courseDir, programId) {
  const programs = JSON.parse(readFileSync(join(CONTENT_DIR, courseDir, '_programs.json'), 'utf8'));
  const byTopic = {};
  for (const [key, byProgram] of Object.entries(programs.lessons)) {
    const item = byProgram[programId];
    if (!item?.theme || item.labNumber) continue;
    const path = join(CONTENT_DIR, courseDir, `${key}.md`);
    if (!existsSync(path)) throw new Error(`${key}.md is in _programs.json but not in content/`);
    if (byTopic[item.theme]) throw new Error(`topic ${item.theme} has two lessons: ${byTopic[item.theme].key}, ${key}`);
    byTopic[item.theme] = { key, path, delivery: item.delivery };
  }
  return byTopic;
}

/** A path of the site (/baseline/x.svg) becomes the file it is served from */
const sitePaths = text => text.replace(/\]\(\/baseline\/([^)\s]+)\)/g, (_, file) => `](public/${file})`);

/**
 * Captions numbered by unit, as in the samples: «Таблиця 2 — Назва» of lecture
 * 3 becomes «Таблиця 3.2 – Назва»; the figure caption likewise.
 */
function numberCaptions(text, unit) {
  return text
    .replace(/^Таблиця (\d+) — /gm, (_, n) => `Таблиця ${unit}.${n} – `)
    .replace(/^Рисунок (\d+) — /gm, (_, n) => `Рисунок ${unit}.${n} – `)
    .replace(/^\*Рис\. (\d+)\. (.+?)\*\s*$/gm, (_, n, name) => `Рисунок ${unit}.${n} – ${name}`);
}

// Pictographs and the variation selector after them: they print as boxes
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]\s?/gu;

/** One heading level lower: the lesson's ### become ####, its #### become ##### */
const demote = text => text.replace(/^(#{3,5}) /gm, '#$1 ');

/** The printed text of a lesson: plan items as numbered headings over its main sections */
function lessonBody(lesson, data, body, unit) {
  const main = mainSections(body);
  const counts = data.planSections.map(Number);
  const intro = body.slice(0, body.search(/^## /m)).trim();

  const parts = [];
  let next = 0;
  data.plan.forEach((item, i) => {
    parts.push(`## ${i + 1}. ${item}`);
    if (i === 0 && intro) parts.push(intro);
    for (const section of main.slice(next, next + counts[i])) {
      const heading = section.heading.replace(EMOJI, '').trim();
      if (!UNPRINTED_HEADINGS.test(heading)) parts.push(`### ${heading}`);
      parts.push(demote(section.text.trim()));
    }
    next += counts[i];
  });
  return numberCaptions(sitePaths(parts.join('\n\n')), unit).replace(EMOJI, '');
}

/** The self-study tasks of a lesson, without their heading */
function tasksOf(body) {
  const section = sections(body).find(s => s.heading.trim() === TASKS_HEADING);
  return section.text.trim().replace(EMOJI, '');
}

/** A topic title as printed: straight quotes of the programme become «ялинки» */
const printedTitle = title => title.replace(/"([^"]+)"/g, '«$1»');

const numbered = items => items.map((item, i) => `${i + 1}. ${item}`).join('\n');
const bulleted = items => items.map(item => `- ${item}`).join('\n');
const label = text => `[**${text}**]{.underline}`;
const references = literature => [].concat(literature ?? []).join('; ');

// --- units -----------------------------------------------------------------

function lectureUnit(number, topic, lesson) {
  const { data, body } = parseFrontmatter(readFileSync(lesson.path, 'utf8'));
  return [
    `# Лекція ${number}. ${topic.title}`,
    `• ${label('Мета:')} **${data.goal}**`,
    `• ${label('План проведення лекції:')}`,
    bulleted(data.plan),
    lessonBody(lesson, data, body, number),
    `• ${label('Питання для самоконтролю:')}`,
    numbered(data.selfCheck),
    `• ${label('Джерела:')} ${references(topic.literature)}`
  ].join('\n\n');
}

function srsUnit(number, topic, lesson, lecture) {
  const { data, body } = parseFrontmatter(readFileSync(lesson.path, 'utf8'));
  const head = [
    `# СРС № ${number}`,
    `**Тема:** **${topic.title}**`
  ];
  const tail = [
    `• ${label('Завдання для самостійної роботи:')}`,
    tasksOf(body),
    `• ${label('Перелік питань для самоконтролю:')}`,
    numbered(data.selfCheck),
    `• ***Джерело інформації:*** ${references(topic.literature)}`
  ];

  if (lecture) {
    // The group hears this topic as a lecture: its text is in the конспект
    return [
      ...head,
      `• ${label('Методичні рекомендації (вказівки) до самостійного вивчення:')} ${PART_RECOMMENDATION}`,
      `• ${label('План:')}`,
      bulleted(data.plan),
      `Теоретичний матеріал теми викладено в конспекті лекцій: лекція ${lecture.number} «${lecture.title}».`,
      ...tail
    ].join('\n\n');
  }
  return [
    ...head,
    `• ${label('Методичні рекомендації (вказівки) до самостійного вивчення:')} ${RECOMMENDATION}`,
    `• ${label('План:')}`,
    bulleted(data.plan),
    lessonBody(lesson, data, body, number),
    ...tail
  ].join('\n\n');
}

// --- build -----------------------------------------------------------------

function build(courseDir, programId, kindName) {
  const kind = KINDS[kindName];
  if (!kind) throw new Error(`unknown document "${kindName}"; known: ${Object.keys(KINDS).join(', ')}`);
  const subject = SUBJECT_MAP[courseDir];
  const configPath = join(PACKAGES_DIR, `${courseDir}.json`);
  const themesPath = join(PACKAGES_DIR, `${courseDir}.themes.json`);
  if (!subject || !existsSync(configPath) || !existsSync(themesPath)) {
    throw new Error(`no package config or themes for "${courseDir}" in scripts/packages/`);
  }

  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const program = config.programs[programId];
  const themes = JSON.parse(readFileSync(themesPath, 'utf8')).programs[programId];
  if (!program || !themes) throw new Error(`no group "${programId}" in ${courseDir}.json or its themes`);

  const lessons = lessonsByTopic(courseDir, programId);
  const lectureTopics = Object.entries(themes.lecture);
  const topics = Object.entries(themes[kind.table]);

  // Every lesson the document prints must carry what it needs
  const problems = topics.flatMap(([id]) => {
    const lesson = lessons[id];
    if (!lesson) return [`topic ${id}: no lesson in _programs.json for ${programId}`];
    return checkLesson(lesson.path).map(p => `${lesson.key}: ${p}`);
  });
  if (problems.length) throw new Error(`lessons are not ready:\n  ${problems.join('\n  ')}`);

  // Lecture numbers, for the self-study parts that point to them
  const lectureOf = Object.fromEntries(lectureTopics.map(([id, topic], i) => [id, { number: i + 1, title: printedTitle(topic.title) }]));

  const entries = [];
  const units = [];
  let module = null;
  topics.forEach(([id, rawTopic], i) => {
    const topic = { ...rawTopic, title: printedTitle(rawTopic.title) };
    const number = i + 1;
    const moduleId = id.split('.')[0];
    if (moduleId !== module) {
      module = moduleId;
      entries.push({ module: `Модуль ${moduleId}. ${themes.modules[moduleId] ?? ''}`.trim() });
    }
    const lesson = lessons[id];
    if (kindName === 'lectures') {
      entries.push({ number: `№${number}`, title: topic.title, marker: `Лекція ${number}.` });
      units.push(lectureUnit(number, topic, lesson));
    } else {
      entries.push({ number: `№${number}`, title: topic.title, marker: `СРС № ${number}` });
      units.push(srsUnit(number, topic, lesson, lectureOf[id]));
    }
  });
  entries.push({ title: 'Рекомендована література', marker: 'РЕКОМЕНДОВАНА ЛІТЕРАТУРА' });

  const markdown = withPages => [
    raw(
      titlePage(config, program, kind.title) + PAGE_BREAK +
      reversePage(config, program, kind.phrase) + PAGE_BREAK +
      contentsPage(kind.contents, kind.headers, withPages) + PAGE_BREAK
    ),
    ...units.flatMap((unit, i) => i === 0 ? [unit] : [raw(PAGE_BREAK), unit]),
    raw(PAGE_BREAK),
    literatureSection(config)
  ].join('\n\n');

  const outputDir = join(OUTPUT_DIR, subject, programId);
  mkdirSync(outputDir, { recursive: true });
  const groupName = program.group.replace(/\//g, '-');
  const outputPath = join(outputDir, `${kind.file}_${SUBJECT_NAMES[subject]}_${groupName}.docx`);

  const work = mkdtempSync(join(tmpdir(), 'nmk-'));
  const source = join(work, 'nmk.md');
  const write = withPages => {
    writeFileSync(source, markdown(withPages));
    convert(source, outputPath, {
      referenceDoc: TEMPLATE_PATH,
      filter: FILTER_PATH,
      layout: LAYOUT,
      cwd: ROOT_DIR,
      resourcePath: ROOT_DIR,
      dateFrom: join(CONTENT_DIR, courseDir),
      properties: { title: `${kind.phrase} з дисципліни «${config.discipline}», ${program.group}`, author: config.author.split(',')[0] }
    });
    applyTemplateSection(outputPath, TEMPLATE_PATH, sourceDateEpoch(join(CONTENT_DIR, courseDir)));
  };

  try {
    // Title, reverse and contents come first; the contents may take two pages
    buildWithPages(write, entries, 3, outputPath);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`[ok] ${outputPath.slice(ROOT_DIR.length + 1)}`);
}

const [courseDir, programId, kindName] = process.argv.slice(2);
if (!courseDir || !programId || !kindName) {
  console.error('Usage: node scripts/build-nmk-docx.mjs <course> <program> <lectures|srs>');
  console.error('  e.g. node scripts/build-nmk-docx.mjs 01-operating-systems pz-24 lectures');
  process.exit(1);
}

try {
  build(courseDir, programId, kindName);
} catch (error) {
  console.error(`[error] ${error.message}`);
  process.exit(1);
}
