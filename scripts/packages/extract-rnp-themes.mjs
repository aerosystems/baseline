#!/usr/bin/env node
/**
 * Extracts from the work programmes (РНП) of the groups what the printed
 * documents need per topic: the topic title as the programme words it and the
 * literature reference of that topic (sections 5 «Лекційний матеріал» and
 * 7 «Самостійна робота»), and the lab works of section 6 with their hours.
 *
 * The programmes are local only (data/ is not in git); the result,
 * scripts/packages/<course>.themes.json, is committed and read by the
 * generators. Re-run after a programme changes.
 *
 * In a programme a module row holds several subtopics in one cell, one per
 * paragraph, and the literature cell holds one line per subtopic (the module
 * heading has none). A topic with a single subtopic may have two literature
 * lines (4.1, 4.2): both belong to it and are kept as a list.
 *
 * The tables are found by their content, not by position: the two tables
 * whose header has «Література» are sections 5 and 7 (in that order), the one
 * with «Основні вимоги» in the header, no «Література» and «Лабораторна
 * робота №» rows is section 6.
 *
 * Usage: node scripts/packages/extract-rnp-themes.mjs [course]
 *   (default 01-operating-systems; the programmes of a course are listed below)
 */

import { spawnSync } from 'child_process';
import { existsSync, writeFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..', '..');

const COURSES = {
  '01-operating-systems': {
    'pz-24': 'data/РНП_ОС_ПЗ-24-1-9_Костенко_2.docx',
    'pz-25': 'data/РНП_ОС_ПЗ-25-1-9_Костенко_2.docx',
    'kmp-23': 'data/РНП_ОС_КМП-23-1-9_Костенко_2.docx'
  },
  '02-software-security-methods': {
    'pz-23': 'data/РНП_ПМЗІ_ПЗ-23-1-9_Костенко_2.docx'
  }
};
// How the references of a course are written (section 13 of its programmes)
const NOTATION = {
  '01-operating-systems': 'Л1–Л5 — базова, ЛД1–ЛД5 — додаткова, ЛЕ1–ЛЕ5 — електронні ресурси (розділ 13 РНП); сторінки «с.N-M».',
  '02-software-security-methods': 'Л1–Л4 — базова, ЛД1–ЛД9 — додаткова, ЛЕ1–ЛЕ3 — електронні ресурси (розділ 13 РНП); сторінки «с. N-M».'
};
const COURSE = process.argv[2] ?? '01-operating-systems';
const PROGRAMMES = COURSES[COURSE];
if (!PROGRAMMES) throw new Error(`unknown course "${COURSE}"; known: ${Object.keys(COURSES).join(', ')}`);

const TOKEN = /(?<![А-ЯІЇЄҐа-яіїєґA-Za-z])Л[ДЕ]?\d(?!\d)/;
const TOPIC = /^\s*(\d+)\.(\d+)\.?\s+(.*\S)\s*$/;
// «1 Основи…», «2. Паралельність…» (ОС) or «Тема 1. Основи криптографії…» (ПМЗІ)
const MODULE = /^\s*(?:Тема\s+)?(\d+)\.?\s+(\D.*\S)\s*$/;

const decode = text => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const clean = text => text.replace(/\s+/g, ' ').trim();

/** Top-level elements matching an open/close tag pair, nested ones included in their parent */
function blocks(xml, tag) {
  const result = [];
  const open = new RegExp(`<${tag}[ >]|</${tag}>`, 'g');
  let depth = 0;
  let start = -1;
  for (const match of xml.matchAll(open)) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth === 0) result.push(xml.slice(start, match.index + match[0].length));
    } else {
      if (depth === 0) start = match.index;
      depth += 1;
    }
  }
  return result;
}

// Text of every paragraph; a tab or a line break counts as a space, so
// «1.1⇥Вступ» stays a topic line
const paragraphs = cell => blocks(cell, 'w:p').map(p =>
  decode([...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br|cr)\/>/g)].map(m => m[1] ?? ' ').join('')));

function readDocument(path) {
  const result = spawnSync('unzip', ['-p', path, 'word/document.xml'], { encoding: 'utf8', maxBuffer: 1 << 28 });
  if (result.status !== 0) throw new Error(`cannot read ${path}: ${result.stderr}`);
  return result.stdout;
}

/** Topics of a section-5/7 table: { "1.1": { title, literature } }, and module titles */
function topicTable(table) {
  const topics = {};
  const modules = {};
  for (const row of blocks(table, 'w:tr')) {
    const cells = blocks(row, 'w:tc').map(paragraphs);
    // A module title is the first paragraph of its subtopics' cell (ПЗ-24) or
    // a row of its own (ПЗ-25, КМП-23); hours, «Всього:» and the 1 2 3 4 5
    // header row do not match: they have no letters after the number
    for (const cell of cells) for (const text of cell) {
      const module = !TOPIC.test(text) && !TOKEN.test(text) && text.match(MODULE);
      if (module) modules[module[1]] = clean(module[2]).replace(/\.$/, '');
    }
    const topicCell = cells.find(cell => cell.some(text => TOPIC.test(text)));
    if (!topicCell) continue;
    const subtopics = topicCell.filter(text => TOPIC.test(text)).map(text => {
      const [, module, topic, title] = text.match(TOPIC);
      return { id: `${module}.${topic}`, title: clean(title).replace(/\.$/, '') };
    });
    const literature = (cells.find(cell => cell.some(text => TOKEN.test(text))) ?? [])
      .filter(text => TOKEN.test(text)).map(clean);

    let pairs;
    if (literature.length === subtopics.length) pairs = subtopics.map((s, i) => [s, literature[i]]);
    else if (subtopics.length === 1) pairs = [[subtopics[0], literature.length ? literature : null]];
    else throw new Error(`subtopics ${subtopics.map(s => s.id).join(', ')} have ${literature.length} literature lines`);

    for (const [subtopic, refs] of pairs) {
      topics[subtopic.id] = { title: subtopic.title, literature: refs };
    }
  }
  return { topics, modules };
}

/** Lab works of section 6: { "1": { title, hours } } */
function labTable(table) {
  const labs = {};
  for (const row of blocks(table, 'w:tr')) {
    const cells = blocks(row, 'w:tc').map(cell => clean(paragraphs(cell).join(' ')));
    const index = cells.findIndex(text => /^Лабораторна робота №\s*\d+/.test(text));
    if (index === -1) continue;
    const [, number, title] = cells[index].match(/^Лабораторна робота №\s*(\d+)\.?\s*(.*)$/);
    const hours = Number(cells.slice(index + 1).find(text => /^\d+$/.test(text)));
    labs[number] = { title: title.trim().replace(/\.$/, '').trim(), hours: Number.isFinite(hours) ? hours : null };
  }
  return labs;
}

const output = {
  _about: 'Теми робочих навчальних програм (РНП) груп: назва теми й посилання на літературу з розділів 5 (lecture) і 7 (self-study), лабораторні роботи з розділу 6. Згенеровано scripts/packages/extract-rnp-themes.mjs з data/РНП_*_2.docx — не редагувати вручну, а перезапустити.',
  _notation: `${NOTATION[COURSE]} Масив літератури — дві лінії однієї теми.`,
  programs: {}
};

for (const [program, file] of Object.entries(PROGRAMMES)) {
  const path = join(ROOT_DIR, file);
  if (!existsSync(path)) throw new Error(`${file} not found`);
  const tables = blocks(readDocument(path).match(/<w:body>[\s\S]*<\/w:body>/)[0], 'w:tbl');
  const header = table => paragraphs(blocks(table, 'w:tr')[0] ?? '').join(' ');
  const withLiterature = tables.filter(table => /Література/.test(header(table)));
  // Section 6 has the header of sections 5 and 7 («Основні вимоги до знань…»)
  // without «Література»; the structure table also lists the labs, so the rows
  // alone do not tell it
  const labs = tables.filter(table => /Основні вимоги/.test(header(table)) && !/Література/.test(header(table)) &&
    /Лабораторна робота №/.test(paragraphs(table).join(' ')));
  if (withLiterature.length !== 2) throw new Error(`${file}: expected 2 topic tables with «Література», found ${withLiterature.length}`);
  if (labs.length !== 1) throw new Error(`${file}: expected 1 lab table, found ${labs.length}`);

  const lecture = topicTable(withLiterature[0]);
  const selfStudy = topicTable(withLiterature[1]);
  output.programs[program] = {
    source: file.replace(/^data\//, ''),
    modules: { ...selfStudy.modules, ...lecture.modules },
    lecture: lecture.topics,
    'self-study': selfStudy.topics,
    lab: labTable(labs[0])
  };
  const counts = ['lecture', 'self-study', 'lab'].map(kind => `${kind} ${Object.keys(output.programs[program][kind]).length}`);
  console.log(`[ok] ${program}: ${counts.join(', ')}`);
}

const target = join(__dirname, `${COURSE}.themes.json`);
writeFileSync(target, JSON.stringify(output, null, 2) + '\n');
console.log(`[ok] ${target.slice(ROOT_DIR.length + 1)}`);
