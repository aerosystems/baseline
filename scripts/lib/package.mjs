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
export function paragraph(runs, { align = 'left', size = 14, before = 0, after = 0, line = 240, indent = 0, firstLine = 0, hanging = 0, keepNext = false } = {}) {
  const list = typeof runs === 'string' ? [[runs, {}]] : runs;
  const props = (style = {}) => {
    const sz = (style.size ?? size) * 2;
    return '<w:rPr><w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>' +
      (style.bold ? '<w:b/><w:bCs/>' : '') +
      (style.underline ? '<w:u w:val="single"/>' : '') +
      `<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/></w:rPr>`;
  };
  const text = list.map(([value, style]) =>
    `<w:r>${props(style)}<w:t xml:space="preserve">${escape(value)}</w:t></w:r>`).join('');

  return '<w:p><w:pPr>' +
    (keepNext ? '<w:keepNext/>' : '') +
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
      // A row of one cell spans the whole width (a module heading)
      if (cells.length === 1) return `<w:tr>${cell(widths.reduce((a, b) => a + b, 0), cells[0], widths.length)}</w:tr>`;
      return `<w:tr>${cells.map((content, i) => cell(widths[i], content)).join('')}</w:tr>`;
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
    paragraph([['Укладач: ', {}], [config.author, {}]], { line }),
    blank(3),
    paragraph(
      `${subjectPhrase} розглянуто та схвалено на засіданні циклової комісії ` +
      `${config.commission} ${config.collegeShort}`, body),
    blank(),
    paragraph(`Протокол від ${config.approval.date} № ${config.approval.number}`, { line }),
    blank(2),
    paragraph(`Голова циклової комісії: _______________ ${config.approval.head}`, { line })
  ].join('');
}

/**
 * The contents table: a header row, then entries { number, title, page } and
 * module rows { module: title } in bold across the whole width
 */
export function contentsPage(title, headers, entries) {
  const cellText = (text, { bold = false, align = 'left' } = {}) =>
    paragraph([[text, { bold }]], { line: 240, after: 20, align });
  const row = (number, text, page, bold = false) => [
    cellText(number, { bold }),
    cellText(text, { bold, align: bold ? 'center' : 'left' }),
    cellText(page === undefined ? '' : String(page), { bold, align: 'right' })
  ];
  // The first column holds «Лабораторна робота» on one line; the header row
  // is regular, as in the samples
  const first = 2268;
  const last = 1134;
  const header = headers.map((text, i) => cellText(text, { align: i === 2 ? 'right' : i === 1 ? 'center' : 'left' }));
  return paragraph([[title, { bold: true }]], { align: 'center', after: 240 }) +
    plainTable([first, TEXT_WIDTH - first - last, last], [
      header,
      ...entries.map(entry => entry.module
        ? [cellText(entry.module, { bold: true, align: 'center' })]
        : row(entry.number ?? '', entry.title, entry.page))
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
  const item = (text, i) => paragraph(`${i + 1}. ${text}`, { align: 'left', indent: 425, hanging: 425, after: 60 });
  const parts = config.literature.map(({ heading, items }) =>
    `## ${heading}\n` + raw(items.map(item).join('')));
  return `# РЕКОМЕНДОВАНА ЛІТЕРАТУРА\n\n${parts.join('\n\n')}`;
}

/**
 * Captions numbered by unit, as in the samples: «Таблиця 2 — Назва» of lecture
 * 3 (lab 3) becomes «Таблиця 3.2 – Назва»; the figure caption likewise. Only
 * the end of the line is taken, never the blank line after it.
 */
export function numberCaptions(text, unit) {
  return text
    .replace(/^Таблиця (\d+) — /gm, (_, n) => `Таблиця ${unit}.${n} – `)
    .replace(/^Рисунок (\d+) — /gm, (_, n) => `Рисунок ${unit}.${n} – `)
    .replace(/^\*Рис\. (\d+)\. (.+?)\*[ \t]*$/gm, (_, n, name) => `Рисунок ${unit}.${n} – ${name}`);
}

/** «с.38-44» never breaks at its hyphen: a no-break hyphen between digits */
export const unbrokenRanges = text => text.replace(/(\d)-(\d)/g, '$1\u2011$2');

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
export function pagesOf(docxPath, soffice) {
  const work = mkdtempSync(join(tmpdir(), 'package-pages-'));
  try {
    const convert = spawnSync(soffice, [
      `-env:UserInstallation=file://${join(work, 'profile')}`,
      '--headless', '--convert-to', 'pdf', '--outdir', work, docxPath
    ], { encoding: 'utf8' });
    const pdf = readdirSync(work).find(name => name.endsWith('.pdf'));
    if (convert.status !== 0 || !pdf) throw new Error(`LibreOffice could not set the document: ${convert.stderr}`);

    const text = spawnSync('pdftotext', ['-layout', join(work, pdf), '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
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

/**
 * Builds a document twice: once to find where every part starts, once with
 * those pages in the contents. Then checks the pages did not move.
 */
export function buildWithPages(write, entries, firstBodyPage, outputPath) {
  write(entries);
  const soffice = findSoffice();
  if (!soffice) {
    console.warn('[warn] LibreOffice not found: the contents are left without page numbers');
    return;
  }
  const numbered = startPages(pagesOf(outputPath, soffice), entries, firstBodyPage);
  write(numbered);
  // The numbers take the same room as the blanks did, so the pages stay put;
  // check it rather than trust it
  const check = startPages(pagesOf(outputPath, soffice), entries, firstBodyPage);
  const moved = check.filter((entry, i) => entry.page !== numbered[i].page);
  if (moved.length) throw new Error(`pages moved after numbering: ${moved.map(e => e.marker).join(', ')}`);
  const parts = check.filter(entry => !entry.module);
  console.log(`[ok] ${parts.length} parts, last starts on page ${parts.at(-1).page}`);
}
