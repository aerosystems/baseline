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
import { spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

import { convert, sourceDateEpoch } from './lib/docx.mjs';
import { parseFrontmatter } from './lib/frontmatter.mjs';
import {
  LAYOUT, PAGE_BREAK, apostrophes, applyTemplateSection, buildWithPages, codeGlyphs, contentsPage, literatureSection, numberCaptions,
  paragraph, printedTitle, proseScripts, richRuns, unbrokenRanges,
  raw, reversePage, titlePage
} from './lib/package.mjs';
import { LEVELS, TASKS_HEADING, checkLesson, mainSections, sections, taskLevels } from './check-nmk-content.mjs';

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
    headers: ['Лекція', 'Назва теми лекції', 'сторінка']
  },
  srs: {
    title: ['ПАКЕТ МЕТОДИЧНОГО ЗАБЕЗПЕЧЕННЯ', 'САМОСТІЙНОЇ РОБОТИ СТУДЕНТІВ'],
    phrase: 'Пакет методичного забезпечення самостійної роботи студентів',
    file: 'Пакет_СРС',
    table: 'self-study',
    contents: 'Перелік методичних матеріалів для СРС',
    headers: ['СРС', 'Назва теми', 'сторінка']
  }
};

// Sections whose heading means nothing on paper: their text stays, the
// heading goes
// («Hook / Захоплюючий вступ» too: every part of the heading is checked)
const UNPRINTED_PART = /^(Hook|Захоплюючий вступ)$/i;
const unprinted = heading => heading.split('/').every(part => UNPRINTED_PART.test(part.trim()));

const RECOMMENDATION =
  'при вивченні теми дотримуватися плану, що наданий; виконати завдання для самостійної роботи. Для закріплення матеріалу відповісти на питання самоконтролю.';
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

/**
 * An image of the site (/baseline/x.svg) becomes the file it is served from;
 * an SVG is set to PNG first, which every version of Word shows (Word 2013
 * shows an empty frame for an SVG without a fallback). The alt text goes: the
 * caption is the «Рисунок N.M» line under the image, not a second one.
 */
const IMAGE_DIR = join(tmpdir(), 'nmk-images');
function printedImage(file) {
  const source = join(ROOT_DIR, 'public', file);
  if (!file.endsWith('.svg')) return source;
  mkdirSync(IMAGE_DIR, { recursive: true });
  const target = join(IMAGE_DIR, file.replace(/\//g, '_').replace(/\.svg$/, '.png'));
  const result = spawnSync('magick', ['-density', '200', source, target], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error(`cannot set ${file} to PNG (ImageMagick): ${result.stderr}`);
  return target;
}
const sitePaths = text => text.replace(/!\[[^\]]*\]\(\/baseline\/([^)\s]+)\)/g, (_, file) => `![](${printedImage(file)})`);

// Pictographs print as boxes or colour emoji: outside code they go; inside
// code every character the code font lacks becomes one it has (lib/package.mjs)
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}]\s?/gu;
function withoutEmoji(text) {
  return proseScripts(codeGlyphs(text)).split(/(^```[\s\S]*?^```[ \t]*$)/m)
    // a table cell that says yes or no by a mark alone says it in words
    .map((part, i) => i % 2 ? part : part
      .replace(/(?<=\|)[ \t]*✅[ \t]*(?=\|)/g, ' так ')
      .replace(/(?<=\|)[ \t]*❌[ \t]*(?=\|)/g, ' ні ')
      .replace(EMOJI, ''))
    .join('');
}

// A lecture-room prompt reads, in a document for self-study and in the
// конспект, as a question to think over
const forPrint = text => text.replace(/\*\*Запитання до аудиторії:?\*\*:?/g, '**Питання для роздумів:**');

/** One heading level lower: the lesson's ### become ####, its #### become ##### */
const demote = text => text.replace(/^(#{3,5}) /gm, '#$1 ');

/** The printed text of a lesson: plan items as numbered headings over its main sections */
function lessonBody(lesson, data, body, unit) {
  const main = mainSections(body);
  const counts = data.planSections.map(Number);
  // The text before the first section, without the label lines of a
  // self-study lesson («**Мета:** …», «**Тривалість:** …»): the unit prints
  // its own aim and the programme gives the hours
  const intro = body.slice(0, body.search(/^## /m))
    .split(/\n{2,}/).filter(block => !/^\*\*[^*\n]+:\*\*/.test(block.trim())).join('\n\n').trim();

  const parts = [];
  let next = 0;
  data.plan.forEach((item, i) => {
    parts.push(`## ${i + 1}. ${item}`);
    if (i === 0 && intro) parts.push(intro);
    const own = main.slice(next, next + counts[i]);
    // the only section of the item that prints a heading
    const lone = own.filter(section => !unprinted(section.heading.replace(EMOJI, '').trim())).length === 1;
    for (const section of own) {
      // «1 Основи криптографії» — the plan numbers the parts, not the lesson
      const heading = section.heading.replace(EMOJI, '').trim().replace(/^\d+(\.\d+)*\.?\s+(?=\D)/, '');
      // a sub-heading that only repeats its plan item is not printed twice,
      // nor the only sub-heading of an item: a part divided into one part
      // just restates, mostly in other words («Чому Linux?» under «Переваги
      // ОС Linux»), the plan item right above it
      const same = lone || heading.toLowerCase().replace(/[.:]$/, '') === item.toLowerCase().replace(/[.:]$/, '');
      if (!unprinted(heading) && !same) parts.push(`### ${heading}`);
      // the lesson's own numbering of its sub-headings («### 2.1 Атбаш»)
      // would clash with the plan's
      // (under a sub-heading not printed, its own sub-headings keep their level)
      const text = lone ? section.text.trim() : demote(section.text.trim());
      parts.push(text.replace(/^(#{3,6} )\d+(\.\d+)*\.?\s+(?=\D)/gm, '$1'));
    }
    next += counts[i];
  });
  return forPrint(withoutEmoji(numberCaptions(sitePaths(parts.join('\n\n')), unit)));
}

/** The level of a list as its own line: «Середній рівень (репродуктивний)» */
const levelLine = text => raw(paragraph([[text, { bold: true, italic: true }]],
  { align: 'left', indent: LAYOUT.list.left - LAYOUT.list.hanging, keepNext: true }));

/** The self-study tasks of a lesson by level, without their heading */
function tasksOf(body) {
  const section = sections(body).find(s => s.heading.trim() === TASKS_HEADING);
  const text = section.text;
  const lead = text.slice(0, text.search(/^### /m)).trim();
  // the lead keeps with the first level: never alone at the foot of a page
  return [lead && raw(paragraph(richRuns(apostrophes(withoutEmoji(lead).replace(/`([^`]*)`/g, '$1'))), { align: 'both', firstLine: 709, keepNext: true })), ...taskLevels(text).flatMap(level => [levelLine(level.level), withoutEmoji(level.text)])]
    .filter(Boolean).join('\n\n');
}

/** The questions for self-control by level */
const selfCheck = data => LEVELS.flatMap((level, i) => [levelLine(level), questions(data[`selfCheck${i + 1}`])]).join('\n\n');

/**
 * A label line of a unit («• Мета: …», «• План проведення лекції:») as its own
 * paragraph that keeps with the next one, so a label never stays alone at
 * the foot of a page. The runs are [text, { bold, underline, italic }].
 */
const labelLine = runs => raw(paragraph(runs, { align: 'both', firstLine: 709, keepNext: true }));

/**
 * The sources line of a unit. A topic the programme gives no literature for
 * gets no line (an empty «Джерело інформації:» read as an omission), and the
 * build says so: the programme is where it has to be filled in.
 */
function sourceLine(topic, text, style) {
  const literature = references(topic.literature);
  if (!literature) {
    console.warn(`[warn] topic «${topic.title}»: no literature in the programme`);
    return [];
  }
  return [labelLine([['• ', {}], [text, style], [' ' + literature, {}]])];
}

/** A unit heading set as in the samples: «СРС № N» centred, bold, underlined */
const centredHeading = text => raw(paragraph([[text, { bold: true, underline: true }]],
  { align: 'center', before: 0, after: 120, keepNext: true, pageBreakBefore: true }));

/**
 * A numbered list of the unit — the plan, the questions for self-control —
 * left-aligned (justified, a wrapped item stretched its spaces), its last item
 * kept with the line after it: the source never stands alone at the top of a
 * page
 */
const questions = items => raw(items.map((item, i) => paragraph(richRuns(`${i + 1}. ${apostrophes(item)}`),
  { align: 'left', indent: LAYOUT.list.left, hanging: LAYOUT.list.hanging, keepNext: i === items.length - 1 })).join(''));

const numbered = items => items.map((item, i) => `${i + 1}. ${apostrophes(item)}`).join('\n');
const references = literature => unbrokenRanges([].concat(literature ?? []).join('; '));

// --- units -----------------------------------------------------------------

function lectureUnit(number, topic, lesson) {
  const { data, body } = parseFrontmatter(readFileSync(lesson.path, 'utf8'));
  return [
    `# Лекція ${number}. ${topic.title}`,
    labelLine([['• ', {}], ['Мета:', { bold: true, underline: true }], ...richRuns(' ' + apostrophes(data.goal), { bold: true })]),
    labelLine([['• ', {}], ['План проведення лекції:', { bold: true, underline: true }]]),
    questions(data.plan),
    lessonBody(lesson, data, body, number),
    labelLine([['• ', {}], ['Питання для самоконтролю:', { bold: true, underline: true }]]),
    selfCheck(data),
    ...sourceLine(topic, 'Джерела:', { bold: true, underline: true })
  ].join('\n\n');
}

function srsUnit(number, topic, lesson, lecture) {
  const { data, body } = parseFrontmatter(readFileSync(lesson.path, 'utf8'));
  // Labels as in the sample: «Тема» underlined, the recommendation and the
  // plan bold, the source bold italic and underlined
  const head = [
    centredHeading(`СРС № ${number}`),
    labelLine([['Тема', { bold: true, underline: true }], [': ', { bold: true }], [topic.title, { bold: true }]])
  ];
  const recommendation = text =>
    labelLine([['• ', {}], ['Методичні рекомендації (вказівки) до самостійного вивчення:', { bold: true }], [' ' + text, {}]]);
  const plan = [labelLine([['• ', {}], ['План:', { bold: true }]]), questions(data.plan)];
  const tail = [
    labelLine([['• ', {}], ['Завдання для самостійної роботи:', { bold: true, underline: true }]]),
    tasksOf(body),
    labelLine([['• ', {}], ['Перелік питань для самоконтролю:', { bold: true, underline: true }]]),
    selfCheck(data),
    ...sourceLine(topic, 'Джерело інформації:', { bold: true, italic: true, underline: true })
  ];

  if (lecture) {
    // The group hears this topic as a lecture: its text is in the конспект
    return [
      ...head,
      recommendation(PART_RECOMMENDATION),
      ...plan,
      `Теоретичний матеріал теми викладено в конспекті лекцій: лекція ${lecture.number} «${lecture.title}».`,
      ...tail
    ].join('\n\n');
  }
  return [
    ...head,
    recommendation(RECOMMENDATION),
    ...plan,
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
      entries.push({ module: printedTitle(`Модуль ${moduleId}. ${themes.modules[moduleId] ?? ''}`.trim()) });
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
      reversePage(config, program, kind.phrase, { line: 240 }) + PAGE_BREAK +
      contentsPage(kind.contents, kind.headers, withPages, { first: 1134 })
    ),
    // Every unit heading and the literature start a page by their style
    ...units,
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
    buildWithPages(write, entries, 3, outputPath, sourceDateEpoch(join(CONTENT_DIR, courseDir)));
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
