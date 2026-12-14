#!/usr/bin/env node
/**
 * Builds the printed package of lab works of one group — "Пакет лабораторних
 * робіт", the document the cycle commission approves and keeps, in the layout
 * of the samples of earlier years (title page, its reverse with the author and
 * the minutes of the commission, the list of works with pages, the safety
 * instruction, the works themselves with their criteria, the literature).
 *
 * The text of every work is its .md in content/ unchanged: the same source
 * the site and the single guides in public/labs/ are built from. The package
 * adds only what a bound document needs and the site does not — the title
 * pages, the safety instruction, the topic line and the literature of every
 * work — and leaves out what only the site needs (lab-filter.lua).
 *
 * The requisites of the package (commission, author, minutes, literature, the
 * room of the safety instruction) live in scripts/packages/<course>.json; the
 * works of the group, their numbers and hours, in _programs.json.
 *
 * The list of works needs page numbers, and only a typesetter knows them: the
 * package is built once, set to PDF by LibreOffice to find on which page every
 * part starts, and built again with those numbers. Word lays a page out much
 * like LibreOffice does; if a number drifts there, it drifts by a page.
 *
 * Usage:
 *   node scripts/build-package-docx.mjs <course> <program>
 *   node scripts/build-package-docx.mjs 01-operating-systems pz-24
 *
 * Prerequisites: pandoc, zip/unzip, xmllint (as for the guides) and LibreOffice
 * with pdftotext for the page numbers — without them the list of works is
 * written without pages and the build says so.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { tmpdir } from 'os';
import { fileURLToPath } from 'url';

import { convert, sourceDateEpoch } from './lib/docx.mjs';
import { parseFrontmatter } from './lib/frontmatter.mjs';
import {
  LAYOUT, PAGE_BREAK, applyTemplateSection, buildWithPages, codeGlyphs, contentsPage, literatureSection, numberCaptions,
  printedTitle, proseScripts, unbrokenRanges,
  paragraph, raw, reversePage, titlePage
} from './lib/package.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const CONTENT_DIR = join(ROOT_DIR, 'content', 'uk');
const PACKAGES_DIR = join(__dirname, 'packages');
const OUTPUT_DIR = join(ROOT_DIR, 'public', 'packages');
const TEMPLATE_PATH = join(__dirname, 'templates', 'package-template.docx');
const FILTER_PATH = join(__dirname, 'templates', 'lab-filter.lua');

const SUBJECT_MAP = { '01-operating-systems': 'os', '02-software-security-methods': 'pmzi' };
const SUBJECT_NAMES = { os: 'ОС', pmzi: 'ПМЗІ' };

/** «ЗАТВЕРДЖУЮ» of the safety instruction, flush to the right half of the page */
function approvalBlock(safety, year) {
  const at = { indent: 4536 };
  return [
    paragraph([['ЗАТВЕРДЖУЮ', { bold: true }]], at),
    paragraph(safety.approverPosition, at),
    paragraph(`______________ ${safety.approverName}`, at),
    paragraph([['(особистий підпис)', { size: 10 }]], { indent: 4536 + 567 }),
    paragraph(`«___» ______________ ${year} р.`, { ...at, after: 360 })
  ].join('');
}


// --- the works -------------------------------------------------------------

/** "4 академічні години", "6 академічних годин" — as the single guides say it */
function academicHours(hours) {
  return `${hours} ${hours >= 5 ? 'академічних годин' : 'академічні години'}`;
}

/** The works of one group in the order of their numbers */
function labsOf(courseDir, programId) {
  const programs = JSON.parse(readFileSync(join(CONTENT_DIR, courseDir, '_programs.json'), 'utf8'));
  const labs = [];

  for (const [key, byProgram] of Object.entries(programs.lessons)) {
    const item = byProgram[programId];
    if (!item?.labNumber) continue;

    const path = join(CONTENT_DIR, courseDir, `${key}.md`);
    if (!existsSync(path)) throw new Error(`${key}.md is in _programs.json but not in content/`);
    labs.push({ key, path, number: item.labNumber, hours: item.hours });
  }

  return labs.sort((a, b) => a.number - b.number);
}

// Sections of a work the single guide has and the package does not: the
// worked example (the package follows the samples, which give the task and
// its course, not a solved one — variant Б of data/nmk/План_НМК_ОС.md)
const PACKAGE_SKIPPED = /^(Приклад виконання|Приклад сеансу роботи)\s*$/;

// Section names of the samples for the ones the guides name otherwise
const PACKAGE_HEADINGS = {
  'Порядок виконання роботи': 'Хід роботи',
  'Контрольні запитання': 'Питання для самоконтролю'
};

/** The work without its site-only and guide-only sections, headings renamed */
function packageText(body) {
  const out = [];
  let skipping = false;
  let fence = false;
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    const heading = !fence && line.match(/^## (.+?)\s*$/);
    if (heading) {
      skipping = PACKAGE_SKIPPED.test(heading[1]);
      if (!skipping && PACKAGE_HEADINGS[heading[1]]) {
        out.push(`## ${PACKAGE_HEADINGS[heading[1]]}`);
        continue;
      }
    }
    if (!skipping) out.push(line);
  }
  return out.join('\n');
}

/**
 * The body of one work: its .md without the frontmatter, the hours of this
 * group, and without its last sections — the grading line of the site and the
 * cheat sheet. The topic goes first, as the programme words it; the criteria
 * and literature lines last, as in the samples.
 */
function labSection(lab, title, criteria, literature) {
  const { body } = parseFrontmatter(readFileSync(lab.path, 'utf8'));
  const cut = body.search(/^## Критерії оцінювання\s*$/m);
  if (cut === -1) throw new Error(`${lab.key}: no "## Критерії оцінювання" section to replace`);

  const text = proseScripts(codeGlyphs(numberCaptions(packageText(body.slice(0, cut).trimEnd()), lab.number)))
    .replace(/^\*\*Тривалість:\*\*.*$/m, `**Тривалість:** ${academicHours(lab.hours)}.`);

  if (!literature) throw new Error(`lab ${lab.number}: no literature in the package config`);

  return [
    `# ЛАБОРАТОРНЕ ЗАНЯТТЯ № ${lab.number}`,
    `**Тема:** ${title}`,
    text,
    `**Критерії оцінювання:** ${criteria}`,
    // left-aligned: long unbreakable ranges stretched a justified line
    raw(paragraph([['Література:', { bold: true }], [` ${unbrokenRanges(literature)}.`, {}]], { align: 'left', firstLine: 709 }))
  ].join('\n\n');
}

/** Part I: the safety instruction for the room the works are done in */
function safetySection(config) {
  const template = readFileSync(join(PACKAGES_DIR, config.safety.template), 'utf8')
    .replace(/<!--[\s\S]*?-->\s*/, '')
    .replace(/\{\{room\}\}/g, config.safety.room);
  // ranges such as «220–230 В» stay on one line
  const text = unbrokenRanges(template);
  const title =
    `Інструкція з охорони праці для здобувачів освіти під час виконання лабораторних робіт ` +
    `з навчальної дисципліни «${config.discipline}» у ${config.safety.room}`;

  return '# ІНСТРУКЦІЯ З ОХОРОНИ ПРАЦІ\n' +
    raw(approvalBlock(config.safety, config.year) +
      paragraph([[title, { bold: true }]], { align: 'center', after: 240, line: 360 })) +
    '\n' + text.trim();
}

// --- build -----------------------------------------------------------------

function build(courseDir, programId) {
  const subject = SUBJECT_MAP[courseDir];
  const configPath = join(PACKAGES_DIR, `${courseDir}.json`);
  if (!subject || !existsSync(configPath)) throw new Error(`no package config for "${courseDir}" in scripts/packages/`);

  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  const program = config.programs[programId];
  if (!program) throw new Error(`no group "${programId}" in ${courseDir}.json; known: ${Object.keys(config.programs).join(', ')}`);

  const labs = labsOf(courseDir, programId);
  if (!labs.length) throw new Error(`no lab works for "${programId}" in _programs.json`);

  // The title of a work as its programme words it (section 6), the .md title
  // when the programme has no such work
  const themesPath = join(PACKAGES_DIR, `${courseDir}.themes.json`);
  const programmeLabs = existsSync(themesPath)
    ? JSON.parse(readFileSync(themesPath, 'utf8')).programs[programId]?.lab ?? {}
    : {};
  const titleOf = lab => printedTitle(programmeLabs[String(lab.number)]?.title
    ?? parseFrontmatter(readFileSync(lab.path, 'utf8')).data.title);
  if (!config.labCriteria) throw new Error(`no labCriteria in ${courseDir}.json`);
  // A lab whose work the course-wide paragraph does not describe (hashing,
  // network protection, authentication in ПМЗІ) has its own
  const criteriaOf = lab => config.labCriteriaByLab?.[lab.key] ?? config.labCriteria;

  const entries = [
    { title: 'Інструкція з охорони праці', marker: 'ІНСТРУКЦІЯ З ОХОРОНИ ПРАЦІ' },
    ...labs.map(lab => ({ number: `№${lab.number}`, title: titleOf(lab), marker: `ЛАБОРАТОРНЕ ЗАНЯТТЯ № ${lab.number}` })),
    { title: 'Рекомендована література', marker: 'РЕКОМЕНДОВАНА ЛІТЕРАТУРА' }
  ];

  const markdown = withPages => [
    raw(
      titlePage(config, program, 'ПАКЕТ ЛАБОРАТОРНИХ РОБІТ') + PAGE_BREAK +
      reversePage(config, program, 'Пакет лабораторних робіт') + PAGE_BREAK +
      contentsPage('Перелік лабораторних робіт', ['Лабораторна робота', 'Тема', 'Сторінка'], withPages, { first: 2268 })
    ),
    safetySection(config),
    // Every lab heading and the literature start a page by their style
    ...labs.map(lab => labSection(lab, titleOf(lab), criteriaOf(lab), config.labLiterature[lab.key])),
    literatureSection(config)
  ].join('\n\n');

  const outputDir = join(OUTPUT_DIR, subject, programId);
  mkdirSync(outputDir, { recursive: true });
  const groupName = program.group.replace(/\//g, '-');
  const outputPath = join(outputDir, `Пакет_лабораторних_робіт_${SUBJECT_NAMES[subject]}_${groupName}.docx`);

  const work = mkdtempSync(join(tmpdir(), 'package-'));
  const source = join(work, 'package.md');
  const write = withPages => {
    writeFileSync(source, markdown(withPages));
    convert(source, outputPath, {
      referenceDoc: TEMPLATE_PATH,
      filter: FILTER_PATH,
      layout: LAYOUT,
      cwd: ROOT_DIR,
      // The date of the package is the date of the last change of the course
      dateFrom: join(CONTENT_DIR, courseDir),
      properties: { title: `Пакет лабораторних робіт з дисципліни «${config.discipline}», ${program.group}`, author: config.author.split(',')[0] }
    });
    applyTemplateSection(outputPath, TEMPLATE_PATH, sourceDateEpoch(join(CONTENT_DIR, courseDir)));
  };

  try {
    // Title, reverse and contents come first; parts start after them
    buildWithPages(write, entries, 3, outputPath, sourceDateEpoch(join(CONTENT_DIR, courseDir)));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  console.log(`[ok] ${outputPath.slice(ROOT_DIR.length + 1)}`);
}

const [courseDir, programId] = process.argv.slice(2);
if (!courseDir || !programId) {
  console.error('Usage: node scripts/build-package-docx.mjs <course> <program>');
  console.error('  e.g. node scripts/build-package-docx.mjs 01-operating-systems pz-24');
  process.exit(1);
}

try {
  build(courseDir, programId);
} catch (error) {
  console.error(`[error] ${error.message}`);
  process.exit(1);
}
