/**
 * Shared part of the printed documents of a group — the lab package
 * (build-package-docx.mjs) and the НМК documents, конспект лекцій and пакет СРС
 * (build-nmk-docx.mjs): title page, its reverse, the contents table with page
 * numbers, the literature, and the page section of the bound template.
 *
 * All of them follow the samples of the cycle commission in data/nmk/example/:
 * the same title page and reverse, a contents table, every unit from a new
 * page, «РЕКОМЕНДОВАНА ЛІТЕРАТУРА» at the end.
 */

import { spawnSync } from 'child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

import { freezeTimestamps, packDocx, run, validatePackage } from './docx.mjs';

// Text width of the bound page (twips): A4 less the 3 cm and 1.5 cm margins
export const TEXT_WIDTH = 11906 - 1701 - 851;

export const LAYOUT = {
  tableWidth: TEXT_WIDTH,
  list: { left: 1134, hanging: 425, bullet: '–' }
};

// --- OOXML for the parts markdown cannot express ---------------------------

const escape = value => String(value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * One paragraph of the title pages. Sizes are in points, spacing in twips.
 * The runs are [text, { bold, underline, size }] pairs, or one string.
 */
export function paragraph(runs, { align = 'left', size = 14, before = 0, after = 0, line = 240, indent = 0, firstLine = 0, hanging = 0, keepNext = false, pageBreakBefore = false } = {}) {
  const list = typeof runs === 'string' ? [[runs, {}]] : runs;
  const props = (style = {}) => {
    const sz = (style.size ?? size) * 2;
    const font = style.math ? 'Cambria Math' : 'Times New Roman';
    return `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}" w:cs="${font}"/>` +
      (style.bold ? '<w:b/><w:bCs/>' : '') +
      (style.italic ? '<w:i/><w:iCs/>' : '') +
      (style.vertAlign ? `<w:vertAlign w:val="${style.vertAlign}"/>` : '') +
      (style.underline ? '<w:u w:val="single"/>' : '') +
      `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  };
  const text = list.map(([value, style]) =>
    `<w:r>${props(style)}<w:t xml:space="preserve">${escape(value)}</w:t></w:r>`).join('');

  return '<w:p><w:pPr>' +
    (keepNext ? '<w:keepNext/>' : '') +
    (pageBreakBefore ? '<w:pageBreakBefore/>' : '') +
    `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>` +
    `<w:ind w:left="${indent}" ${hanging ? `w:hanging="${hanging}"` : `w:firstLine="${firstLine}"`}/><w:jc w:val="${align}"/>` +
    `${props()}</w:pPr>${text}</w:p>`;
}

export const blank = (count = 1) => paragraph('').repeat(count);

export const PAGE_BREAK = '<w:p><w:pPr><w:spacing w:before="0" w:after="0"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>';

export const raw = xml => '\n```{=openxml}\n' + xml + '\n```\n';

/** A table without borders, for the parts of a page that line up in columns */
export function plainTable(widths, rows) {
  const none = side => `<w:${side} w:val="nil"/>`;
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(none).join('')}</w:tblBorders>`;
  const cell = (width, content, span = 1) =>
    `<w:tc><w:tcPr><w:tcW w:type="dxa" w:w="${width}"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}</w:tcPr>${content || '<w:p/>'}</w:tc>`;

  return '<w:tbl><w:tblPr>' +
    `<w:tblW w:type="dxa" w:w="${widths.reduce((a, b) => a + b, 0)}"/>${borders}<w:tblLayout w:type="fixed"/>` +
    '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="57" w:type="dxa"/></w:tblCellMar>' +
    '<w:tblLook w:val="0000" w:firstRow="0" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="1" w:noVBand="1"/>' +
    `</w:tblPr><w:tblGrid>${widths.map(w => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>` +
    rows.map(cells => {
      // A row of one cell spans the whole width (a module heading); a cell
      // { content, span } spans that many columns
      if (cells.length === 1 && typeof cells[0] === 'string') {
        return `<w:tr>${cell(widths.reduce((a, b) => a + b, 0), cells[0], widths.length)}</w:tr>`;
      }
      let column = 0;
      return `<w:tr>${cells.map(item => {
        const { content, span = 1 } = typeof item === 'string' ? { content: item } : item;
        const width = widths.slice(column, column + span).reduce((a, b) => a + b, 0);
        column += span;
        return cell(width, content, span);
      }).join('')}</w:tr>`;
    }).join('') +
    '</w:tbl>';
}

/** A filled-in line with its caption under it: «ОПЕРАЦІЙНІ СИСТЕМИ» / (назва навчальної дисципліни) */
const captioned = (value, caption) =>
  paragraph([[value, { underline: true }]], { align: 'left' }) +
  paragraph([[caption, { size: 10 }]], { align: 'center', after: 120 });

/** Title page, as in the samples: ministry, college, commission, title, discipline, city and year */
export function titlePage(config, program, documentTitle) {
  const label = text => paragraph(text);
  const title = Array.isArray(documentTitle) ? documentTitle : [documentTitle];
  return [
    paragraph(config.ministry, { align: 'center' }),
    paragraph(config.college, { align: 'center' }),
    blank(),
    paragraph([['Циклова комісія ', {}], [config.commission, { underline: true }]], { align: 'center' }),
    paragraph([['(назва циклової комісії)', { size: 10 }]], { align: 'center' }),
    blank(7),
    ...title.map((line, i) => paragraph([[line, { bold: true }]], { align: 'center', after: i === title.length - 1 ? 480 : 0 })),
    plainTable([2552, TEXT_WIDTH - 2552], [
      [label('з дисципліни'), captioned(`«${config.discipline.toUpperCase()}»`, '(назва навчальної дисципліни)')],
      [label('галузь знань'), captioned(program.field, '(шифр і найменування галузі знань)')],
      [label('спеціальність'), captioned(program.specialty, '(шифр і найменування спеціальності)')]
    ]),
    paragraph(`освітньо-професійна програма «${program.opp}»`),
    paragraph(config.city, { align: 'center', before: title.length > 1 ? 5100 : 5400 }),
    paragraph(String(config.year), { align: 'center' })
  ].join('');
}

/**
 * Reverse of the title page: what the document follows, who wrote it, who
 * approved it. The phrase is the name of this very document — the sample of
 * the self-study package says «Конспект лекцій» here, a copy-paste slip.
 */
export function reversePage(config, program, subjectPhrase, { line = 360 } = {}) {
  const body = { align: 'both', line, firstLine: 709 };
  return [
    paragraph(
      `${subjectPhrase} з дисципліни «${config.discipline}» складений відповідно до освітньо-професійної ` +
      `програми підготовки фахового молодшого бакалавра зі спеціальності ${program.specialty} за ОПП ` +
      `«${program.opp}» та програми навчальної дисципліни.`, body),
    blank(3),
    paragraph([['Укладач: ', {}], [config.author, {}]], { line, firstLine: 709 }),
    blank(3),
    paragraph(
      `${subjectPhrase} розглянуто та схвалено на засіданні циклової комісії ` +
      `${config.commission} ${config.collegeShort}`, body),
    blank(),
    paragraph(`Протокол від ${config.approval.date} № ${config.approval.number}`, { line, firstLine: 709 }),
    blank(2),
    paragraph(`Голова циклової комісії: _______________ ${config.approval.head}`, { line, firstLine: 709 })
  ].join('');
}

/**
 * The contents table: a header row, then entries { number, title, page } and
 * module rows { module: title } in bold across the whole width. An entry
 * without a number (the literature) spans the number and title columns, as
 * in the samples. `first` is the width of the number column: «Лабораторна
 * робота» needs 4 cm, «№12» of a lecture 2 cm.
 */
export function contentsPage(title, headers, entries, { first = 1134 } = {}) {
  const cellText = (text, { bold = false, align = 'left', size = 14 } = {}) =>
    paragraph([[text, { bold, size }]], { line: 240, after: 0, align });
  // «сторінка» at 12 pt fits 2 cm; every centimetre more for the titles keeps
  // a contents of 30 topics on one page, as in the samples
  const last = 1134;
  const middle = TEXT_WIDTH - first - last;
  const header = headers.map((text, i) => cellText(text, { align: i === 2 ? 'right' : i === 1 ? 'center' : 'left', size: 12 }));
  const row = entry => entry.number
    ? [cellText(entry.number), cellText(entry.title), cellText(entry.page === undefined ? '' : String(entry.page), { align: 'right' })]
    : [{ content: cellText(entry.title), span: 2 }, cellText(entry.page === undefined ? '' : String(entry.page), { align: 'right' })];
  return paragraph([[title, { bold: true }]], { align: 'center', after: 240 }) +
    plainTable([first, middle, last], [
      header,
      ...entries.map(entry => entry.module ? [cellText(entry.module, { bold: true, align: 'center' })] : row(entry))
    ]);
}

/**
 * A bibliographic entry as the programme has it: Pandoc's smart typography
 * would join an abbreviation and the next word with a no-break space
 * («3rd ed. San Francisco»), so the dots are escaped, which it leaves alone
 */
export const verbatim = text => text.replace(/\./g, '\\.');

/**
 * The literature, as section 13 of the work programme has it: every part
 * numbered from 1, so Л2 is item 2 of «Базова», ЛД2 of «Додаткова», ЛЕ2 of
 * «Електронні ресурси». The list is the course's, the same for every group.
 */
export function literatureSection(config) {
  // Left-aligned with a hanging number: justified, a long URL stretched its
  // line into gaps; the text goes in as it is, so no smart typography
  // Headings centred and bold as in the samples, whatever the heading styles
  // of the document are
  const item = (text, i) => paragraph(`${i + 1}. ${text}`, { align: 'left', indent: 425, hanging: 425, after: 20 });
  const heading = text => paragraph([[text, { bold: true }]], { align: 'center', before: 240, after: 120, keepNext: true });
  return raw(
    paragraph([['РЕКОМЕНДОВАНА ЛІТЕРАТУРА', { bold: true }]], { align: 'center', after: 240, pageBreakBefore: true, keepNext: true }) +
    config.literature.map(({ heading: title, items }) => heading(title) + items.map(item).join('')).join('')
  );
}

/**
 * Captions numbered by unit, as in the samples: «Таблиця 2 — Назва» of lecture
 * 3 (lab 3) becomes «Таблиця 3.2 – Назва»; the figure caption likewise. Only
 * the end of the line is taken, never the blank line after it.
 */
export function numberCaptions(text, unit) {
  // «Таблиця 2 — Назва (продовження)»: the second half of a table split in
  // the lesson continues the previous number instead of taking a new one
  let previous = null;
  return text
    .replace(/^Таблиця (\d+) — (.*)$/gm, (_, n, name) => {
      if (/\(продовження\)\s*$/.test(name) && previous) return `Продовження таблиці ${unit}.${previous}`;
      previous = n;
      return `Таблиця ${unit}.${n} – ${name}`;
    })
    .replace(/^Рисунок (\d+) — /gm, (_, n) => `Рисунок ${unit}.${n} – `)
    .replace(/^\*Рис\. (\d+)\. (.+?)\*[ \t]*$/gm, (_, n, name) => `Рисунок ${unit}.${n} – ${name}`);
}

/** «с.38-44» never breaks at its hyphen: a no-break hyphen between digits */
export const unbrokenRanges = text => text
  .replace(/(\d)-(\d)/g, '$1\u2011$2')
  // «220–230 В»: a dash range does not break either (word joiners around it)
  .replace(/(\d)–(\d)/g, '$1\u2060–\u2060$2')
  .replace(/(Л[ДЕ]?\d+), с\.( ?)/g, (match, source, space) => `${source},\u00A0с.${space && '\u00A0'}`)
  // «с. 117-118, с. 124» in the ПМЗІ notation: the page number stays with «с.»
  .replace(/с\. (?=\d)/g, 'с.\u00A0');

// --- page layout -----------------------------------------------------------

/**
 * Gives the document the page of its template: margins and the page-number
 * headers. Pandoc 3 carries the section of the reference document over; older
 * Pandoc (2.9 of Ubuntu 22.04) writes an empty <w:sectPr/> and copies the
 * header parts without their relationships. Whatever Pandoc did, the section
 * is set from the template here.
 */
export function applyTemplateSection(docxPath, templatePath, epoch) {
  const work = mkdtempSync(join(tmpdir(), 'package-section-'));
  const template = mkdtempSync(join(tmpdir(), 'package-template-'));

  try {
    run('unzip', ['-o', '-q', docxPath, '-d', work]);
    run('unzip', ['-o', '-q', templatePath, '-d', template]);

    const read = (root, path) => readFileSync(join(root, path), 'utf8');
    const section = read(template, 'word/document.xml').match(/<w:sectPr\b[\s\S]*?<\/w:sectPr>/)?.[0];
    if (!section) throw new Error(`${templatePath} has no page section`);

    const documentPath = join(work, 'word', 'document.xml');
    const document = read(work, 'word/document.xml');
    const last = document.lastIndexOf('<w:sectPr');
    if (last === -1) throw new Error('the document has no page section');
    const end = document.indexOf('</w:body>', last);
    writeFileSync(documentPath, document.slice(0, last) + section + document.slice(end));

    // The headers the section refers to, with their relationships and types
    let rels = read(work, 'word/_rels/document.xml.rels');
    let types = read(work, '[Content_Types].xml');
    const templateRels = read(template, 'word/_rels/document.xml.rels');

    for (const [, id] of section.matchAll(/r:id="([^"]+)"/g)) {
      const relationship = templateRels.match(new RegExp(`<Relationship [^>]*Id="${id}"[^>]*/>`))?.[0];
      const target = relationship?.match(/Target="([^"]+)"/)?.[1];
      if (!target) throw new Error(`${templatePath}: relationship ${id} has no target`);

      writeFileSync(join(work, 'word', target), read(template, `word/${target}`));
      if (!rels.includes(`Id="${id}"`)) rels = rels.replace('</Relationships>', `${relationship}</Relationships>`);
      if (!types.includes(`/word/${target}`)) {
        types = types.replace('</Types>',
          `<Override PartName="/word/${target}" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>`);
      }
    }
    writeFileSync(join(work, 'word', '_rels', 'document.xml.rels'), rels);
    writeFileSync(join(work, '[Content_Types].xml'), types);

    validatePackage(work);
    freezeTimestamps(work, epoch);
    // Packed aside and copied over, as lib/docx.mjs does: the document is
    // overwritten in place, never deleted first
    const packed = `${work}.docx`;
    packDocx(work, packed);
    copyFileSync(packed, docxPath);
    rmSync(packed, { force: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(template, { recursive: true, force: true });
  }
}

// --- page numbers ----------------------------------------------------------

/** LibreOffice in PATH, or where the macOS application keeps it */
export function findSoffice() {
  for (const candidate of ['soffice', 'libreoffice', '/Applications/LibreOffice.app/Contents/MacOS/soffice']) {
    const probe = spawnSync(candidate, ['--version'], { encoding: 'utf8' });
    if (probe.status === 0) return candidate;
  }
  return null;
}

/**
 * Pages of a built document, as text. Page 1 is the title page, so the index
 * plus one is the number printed on the page.
 */
export function pagesOf(docxPath, soffice, textOptions = ['-layout']) {
  const work = mkdtempSync(join(tmpdir(), 'package-pages-'));
  try {
    const convert = spawnSync(soffice, [
      `-env:UserInstallation=file://${join(work, 'profile')}`,
      '--headless', '--convert-to', 'pdf', '--outdir', work, docxPath
    ], { encoding: 'utf8' });
    const pdf = readdirSync(work).find(name => name.endsWith('.pdf'));
    if (convert.status !== 0 || !pdf) throw new Error(`LibreOffice could not set the document: ${convert.stderr}`);

    const text = spawnSync('pdftotext', [...textOptions, join(work, pdf), '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
    if (text.status !== 0) throw new Error(`pdftotext failed: ${text.stderr}`);
    return text.stdout.split('\f');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The page every part starts on, searched after the contents pages */
export function startPages(pages, entries, firstBodyPage) {
  return entries.map(entry => {
    if (entry.module) return entry;
    // "№ 1" must not be found in "№ 10": the number ends where the digits do
    const pattern = new RegExp(`${entry.marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`);
    const index = pages.findIndex((page, i) => i >= firstBodyPage && pattern.test(page));
    if (index === -1) throw new Error(`"${entry.marker}" is not on any page of the document`);
    return { ...entry, page: index + 1 };
  });
}

// --- tables over a page break -------------------------------------------

const DATA_TABLE = /<w:tbl>(?:(?!<\/w:tbl>)[\s\S])*?<w:tblStyle w:val="Table"\s*\/>[\s\S]*?<\/w:tbl>/g;
const ROW = /<w:tr>[\s\S]*?<\/w:tr>/g;
const marker = (table, row) => `QQT${table}R${row}QQ`;

/**
 * A data table that runs over a page break is cut there: the rest goes on
 * under «Продовження таблиці N.M» with the header row again (ДСТУ 3008).
 * Where the breaks are is found by setting the document: `splits` maps a
 * table (counted from 0) to the rows its parts start at. With `mark` every
 * row carries a tiny white marker the set pages give back.
 */
function continueTables(document, splits, mark) {
  let index = -1;
  return document.replace(DATA_TABLE, table => {
    index++;
    const head = table.slice(0, table.search(/<w:tr>/));
    const rows = table.match(ROW) ?? [];
    const header = rows.filter(row => /<w:tblHeader\b/.test(row));
    const marked = rows.map((row, r) => !mark || /<w:tblHeader\b/.test(row) ? row :
      row.replace(/(<w:p>(?:<w:pPr>[\s\S]*?<\/w:pPr>)?)/, `$1<w:r><w:rPr><w:color w:val="FFFFFF"/><w:sz w:val="2"/></w:rPr><w:t>${marker(index, r)}</w:t></w:r>`));
    const cuts = new Set(splits[index] ?? []);
    if (!cuts.size) return head + marked.join('') + '</w:tbl>';

    // the number of the table, from its caption just above it
    const before = document.slice(0, document.indexOf(table));
    const above = before.slice(before.lastIndexOf('<w:p>')).replace(/<[^>]+>/g, '');
    const caption = above.match(/^(?:Таблиця|Продовження таблиці) (\d+(?:\.\d+)*)/)?.[1];
    const label = `<w:p><w:pPr><w:pStyle w:val="TableCaption"/><w:keepNext/></w:pPr><w:r><w:t xml:space="preserve">Продовження таблиці${caption ? ' ' + caption : ''}</w:t></w:r></w:p>`;

    let out = head;
    marked.forEach((row, r) => {
      if (cuts.has(r)) out += '</w:tbl>' + label + head + header.join('');
      out += row;
    });
    return out + '</w:tbl>';
  });
}

/** Opens the built document, changes its body, packs it again */
function editDocument(docxPath, epoch, change) {
  const work = mkdtempSync(join(tmpdir(), 'package-tables-'));
  try {
    run('unzip', ['-o', '-q', docxPath, '-d', work]);
    const path = join(work, 'word', 'document.xml');
    writeFileSync(path, change(readFileSync(path, 'utf8')));
    validatePackage(work);
    freezeTimestamps(work, epoch);
    const packed = `${work}.docx`;
    packDocx(work, packed);
    copyFileSync(packed, docxPath);
    rmSync(packed, { force: true });
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The page (from 0) each marked row is set on, by table */
function rowPages(docxPath, soffice) {
  const work = mkdtempSync(join(tmpdir(), 'package-rows-'));
  try {
    const marked = join(work, 'marked.docx');
    copyFileSync(docxPath, marked);
    const pages = pagesOf(marked, soffice, ['-raw']);
    const found = {};
    pages.forEach((page, p) => {
      for (const [, table, row] of page.replace(/\s+/g, '').matchAll(/QQT(\d+)R(\d+)QQ/g)) {
        (found[table] ??= {})[row] ??= p;
      }
    });
    return found;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Builds a document until no data table runs over a page break without
 * «Продовження таблиці»; a cut moves what follows, so it is set again until
 * nothing new breaks (a few rounds at most)
 */
function writeWithContinuations(write, entries, outputPath, soffice, epoch, splits) {
  const apply = mark => editDocument(outputPath, epoch, document => continueTables(document, splits, mark));
  for (let round = 0; round < 6; round++) {
    write(entries);
    apply(true);
    const pages = rowPages(outputPath, soffice);
    let added = 0;
    for (const [table, rows] of Object.entries(pages)) {
      const numbers = Object.keys(rows).map(Number).sort((a, b) => a - b);
      numbers.forEach((row, i) => {
        if (i === 0 || rows[row] <= rows[numbers[i - 1]]) return;
        const cuts = (splits[table] ??= []);
        if (!cuts.includes(row)) { cuts.push(row); added++; }
      });
    }
    write(entries);
    apply(false);
    if (!added) return;
  }
  console.warn('[warn] table continuations did not settle after 6 rounds');
}

/**
 * Builds a document twice: once to find where every part starts, once with
 * those pages in the contents. Then checks the pages did not move. With an
 * epoch, a data table over a page break goes on under «Продовження таблиці».
 */
export function buildWithPages(write, entries, firstBodyPage, outputPath, epoch) {
  write(entries);
  const soffice = findSoffice();
  if (!soffice) {
    console.warn('[warn] LibreOffice not found: the contents are left without page numbers');
    return;
  }
  const splits = {};
  if (epoch !== undefined) writeWithContinuations(write, entries, outputPath, soffice, epoch, splits);
  const rewrite = list => {
    write(list);
    if (epoch !== undefined) editDocument(outputPath, epoch, document => continueTables(document, splits, false));
  };
  const numbered = startPages(pagesOf(outputPath, soffice), entries, firstBodyPage);
  rewrite(numbered);
  // The numbers take the same room as the blanks did, so the pages stay put;
  // check it rather than trust it
  const check = startPages(pagesOf(outputPath, soffice), entries, firstBodyPage);
  const moved = check.filter((entry, i) => entry.page !== numbered[i].page);
  if (moved.length) throw new Error(`pages moved after numbering: ${moved.map(e => e.marker).join(', ')}`);
  const parts = check.filter(entry => !entry.module);
  console.log(`[ok] ${parts.length} parts, last starts on page ${parts.at(-1).page}`);
}

// --- printable text ------------------------------------------------------

/** A typed apostrophe in a word («комп'ютер») as the typographic one of the text */
export const apostrophes = text => text.replace(/(\p{L})'(\p{L})/gu, '$1’$2');

/** A title as printed: straight quotes become «ялинки», apostrophes typographic */
export const printedTitle = title => apostrophes(title.replace(/"([^"]+)"/g, '«$1»'));

// Characters of code that neither Courier New nor its metric twin Liberation
// Mono has: Word and LibreOffice take them from a fallback font of another
// width, and the right border of an ASCII frame goes out of line. Each is
// printed as a character the font has, one column wide where it can be.
const CODE_GLYPHS = {
  '▶': '►', '◀': '◄', '✅': '+', '✔': '+', '✓': '√', '❌': 'x', '✖': 'x', '✗': 'x', '⚠': '!', '📁': '#', '📂': '#',
  '▣': '■', '▢': '□', '⊞': '+', '⊕': '^', '⊙': '*', '␣': '_', '⋮': ':', '‖': '|', '▏': '|',
  '╱': '/', '╲': '\\', '╳': 'X', '╭': '┌', '╮': '┐', '╰': '└', '╯': '┘',
  'ᵢ': 'i', 'ₙ': 'n', 'ₖ': 'k', 'ₘ': 'm', 'ⱼ': 'j', '₋': '-', '₊': '+',
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9'
};
const SUPERSCRIPT = {
  '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+',
  'ˣ': 'x', 'ᵏ': 'k', 'ⁿ': 'n', 'ᵉ': 'e', 'ᵈ': 'd', 'ⁱ': 'i', 'ᵃ': 'a', 'ᵇ': 'b', 'ᵗ': 't', 'ᵠ': 'φ', '⁽': '(', '⁾': ')'
};
const BORDER = /[│║┃|]/;
const CODE_PATTERN = /[\u{FE0F}\u{200D}]|[①-⑨]|[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣᵏⁿᵉᵈⁱᵃᵇᵗᵠ⁽⁾]+|\p{Extended_Pictographic}|[▣▢⊞⊕⊙␣⋮‖▏╱╲╳╭╮╰╯ᵢₙₖₘⱼ₋₊₀-₉✓✗]/gu;

/** The code form of one character or superscript run */
function codeGlyph(match) {
  if (/^[\u{FE0F}\u{200D}]$/u.test(match)) return '';
  if (/^[①-⑨]$/u.test(match)) return String(match.codePointAt(0) - 0x245f);
  if (/^[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣᵏⁿᵉᵈⁱᵃᵇᵗᵠ⁽⁾]+$/u.test(match)) {
    // 2²⁰ → 2^20, a⁻¹ → a^-1; anything longer in brackets: (1−α)ⁿ⁺¹ → ^(n+1)
    const power = [...match].map(c => SUPERSCRIPT[c]).join('');
    return /^-?\d+$/.test(power) ? `^${power}` : `^(${power})`;
  }
  return CODE_GLYPHS[match] ?? '*';
}

/**
 * One line of code with its characters replaced, its frame kept in line.
 * Every replacement that changes the length is paid back inside its own cell
 * — between the borders around it — from a run of two or more spaces, after
 * it if there is one, else before it. A cell with no room is left as it is,
 * and the build says so.
 */
function codeLine(line) {
  const out = [];
  const changes = [];
  let last = 0;
  for (const match of line.matchAll(CODE_PATTERN)) {
    out.push(...line.slice(last, match.index));
    const glyph = [...codeGlyph(match[0])];
    const delta = glyph.length - [...match[0]].length;
    if (delta) changes.push({ at: out.length, delta });
    out.push(...glyph);
    last = match.index + match[0].length;
  }
  out.push(...line.slice(last));
  if (!changes.length || !BORDER.test(line)) return out.join('');

  for (const change of changes.reverse()) {
    // the cell: from the border before the change to the border after it
    let left = change.at - 1;
    while (left >= 0 && !BORDER.test(out[left])) left--;
    let right = change.at;
    while (right < out.length && !BORDER.test(out[right])) right++;
    // after the last border: nothing on the right to keep in line
    if (right >= out.length) continue;
    const cell = out.slice(left + 1, right).join('');
    const offset = change.at - (left + 1);
    const runs = [...cell.matchAll(/ {2,}/g)].map(m => ({ start: [...cell.slice(0, m.index)].length, length: m[0].length }));
    const run = runs.find(r => r.start >= offset) ?? runs.filter(r => r.start < offset).at(-1);
    if (!run || right >= out.length && change.delta > 0 && !runs.length) {
      console.warn(`[warn] code frame: no room to keep «${line.trim()}» in line`);
      continue;
    }
    const at = left + 1 + run.start;
    const resized = Math.max(1, run.length - change.delta);
    out.splice(at, run.length, ...' '.repeat(resized));
  }
  return out.join('');
}

/** Every fenced block of a markdown text set in characters the code font has */
export function codeGlyphs(markdown) {
  return markdown.split(/(^```[\s\S]*?^```[ \t]*$)/m)
    .map((part, i) => i % 2 ? part.split('\n').map(codeLine).join('\n') : part)
    .join('');
}

// Super- and subscripts typed as Unicode («a⁻¹», «Hₖ», «2⁴⁰») and symbols
// like ⊕: Times New Roman has only ¹²³, so Word drew the rest from another
// font. In running text they become Word's own superscript and subscript
// (Pandoc ^…^, ~…~) and a Cambria Math run for the symbols.
const PROSE_SUPERSCRIPT = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '−', '⁺': '+', 'ˣ': 'x', 'ᵏ': 'k', 'ⁿ': 'n', 'ᵉ': 'e', 'ᵈ': 'd', 'ⁱ': 'i', 'ᵃ': 'a', 'ᵇ': 'b', 'ᵗ': 't', 'ᵠ': 'φ', '⁽': '(', '⁾': ')' };
const PROSE_SUBSCRIPT = { '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4', '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9', '₋': '−', '₊': '+', 'ᵢ': 'i', 'ⱼ': 'j', 'ₖ': 'k', 'ₙ': 'n', 'ₘ': 'm' };
const MATH_SYMBOLS = /[⊕⊙⊞✓⊗∧∨¬≡∑∏√∞]/gu;

function proseLine(text) {
  return text
    // Pandoc's ^…^ takes no spaces, and «(» opening a run is fine inside it
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣᵏⁿᵉᵈⁱᵃᵇᵗᵠ⁽⁾]+/gu, run => `^${[...run].map(c => PROSE_SUPERSCRIPT[c]).join('')}^`)
    .replace(/[₀₁₂₃₄₅₆₇₈₉₋₊ᵢⱼₖₙₘ]+/gu, run => `~${[...run].map(c => PROSE_SUBSCRIPT[c]).join('')}~`)
    .replace(MATH_SYMBOLS, symbol => `[${symbol}]{custom-style="MathSymbol"}`);
}

/** Running text (never code: fenced blocks and inline `code` stay as typed) set in characters the body font has */
export function proseScripts(markdown) {
  return markdown.split(/(^```[\s\S]*?^```[ \t]*$)/m)
    .map((part, i) => i % 2 ? part : part.split(/(`[^`\n]*`)/).map((piece, j) => j % 2 ? piece : proseLine(piece)).join(''))
    .join('');
}

/**
 * Runs for a raw paragraph from text that may hold Unicode super- and
 * subscripts or symbols: the same treatment as proseScripts gives running
 * text, for the lines the generators set themselves (questions, plan, aim)
 */
export function richRuns(text, style = {}) {
  const runs = [];
  const pattern = /([⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ˣᵏⁿᵉᵈⁱᵃᵇᵗᵠ⁽⁾]+)|([₀₁₂₃₄₅₆₇₈₉₋₊ᵢⱼₖₙₘ]+)|([⊕⊙⊞✓⊗∧∨¬≡∑∏√∞])/gu;
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > last) runs.push([text.slice(last, match.index), style]);
    if (match[1]) runs.push([[...match[1]].map(c => PROSE_SUPERSCRIPT[c]).join(''), { ...style, vertAlign: 'superscript' }]);
    else if (match[2]) runs.push([[...match[2]].map(c => PROSE_SUBSCRIPT[c]).join(''), { ...style, vertAlign: 'subscript' }]);
    else runs.push([match[3], { ...style, math: true }]);
    last = match.index + match[0].length;
  }
  if (last < text.length) runs.push([text.slice(last), style]);
  return runs;
}
