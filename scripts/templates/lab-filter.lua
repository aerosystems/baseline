--[[
  Pandoc filter for lab .docx generation.

  Markdown is the single source for both the web UI and the printable
  methodical guide, so the filter reshapes the document to the layout of the
  reference guides in data/:

    * drops sections that belong to the site only (grading criteria live in a
      separate document, cheat sheets are ASCII art that does not survive
      Word);
    * marks "Таблиця N — ..." / "Рисунок N — ..." paragraphs as captions so
      they are centred above the object instead of being justified body text;
    * "double quotes" become «ялинки»;
    * lists and checkboxes keep the reader's own markers — their geometry is
      patched in scripts/generate-docx.js.
]]

-- Section headings excluded from the .docx. Lua has no Unicode case folding,
-- so Cyrillic titles are listed exactly as they are written in the markdown.
local SKIPPED_SECTIONS = {
  ['Передумови'] = true,
  ['Критерії оцінювання'] = true,
  ['Cheat Sheet'] = true,
  ['Cheat sheet'] = true,
  ['Шпаргалка'] = true,
  ['Додаткові ресурси'] = true,
  ['Приклад звіту'] = true,
}

local function is_skipped(header)
  local text = pandoc.utils.stringify(header):gsub('^%s*(.-)%s*$', '%1')
  return SKIPPED_SECTIONS[text] == true
end

--- "термін" → «термін»: Pandoc sets English quotes, Ukrainian text takes
--- «ялинки». Single quotes stay — in the material they are character literals
--- ('A') and apostrophes, not quotation
function Quoted(quoted)
  if quoted.quotetype ~= 'DoubleQuote' then return nil end

  local inlines = pandoc.List({ pandoc.Str('«') })
  inlines:extend(quoted.content)
  inlines:insert(pandoc.Str('»'))
  return inlines
end

--- Column widths from what the columns hold. Pandoc takes them from the
--- dashes of the separator row whenever a row is longer than a line, and a
--- column of short words then came out wide while a column of sentences was
--- squeezed until words broke («сполученн/я», «SIGTE/RM», «1/0»). A column
--- gets at least the room of its longest word (and «№» of its two-digit
--- numbers); the rest of the width goes to the columns by how much text
--- they hold.
local function cell_texts(rows, column)
  local texts = {}
  for _, row in ipairs(rows) do
    local cell = row.cells[column]
    if cell then texts[#texts + 1] = pandoc.utils.stringify(cell.contents) end
  end
  return texts
end

function Table(tbl)
  local count = #tbl.colspecs
  if count < 2 then return nil end
  local rows = {}
  for _, row in ipairs(tbl.head.rows) do rows[#rows + 1] = row end
  for _, body in ipairs(tbl.bodies) do
    for _, row in ipairs(body.body) do rows[#rows + 1] = row end
  end

  local minimum, weight = {}, {}
  for column = 1, count do
    local word, total = 2, 0
    for _, text in ipairs(cell_texts(rows, column)) do
      for token in text:gmatch('%S+') do
        local length = utf8.len(token) or #token
        if length > word then word = length end
      end
      local length = utf8.len(text) or #text
      if length > total then total = length end
    end
    minimum[column] = word + 1
    weight[column] = math.max(word + 1, math.min(total, 60))
  end

  -- The floor of a column is real width: its longest word at the size of
  -- table text (about 145 twips a character at 12 pt, a bold Cyrillic header
  -- included) plus the cell padding, as a share of the text width of the page
  local TEXT_WIDTH, PER_CHAR, PADDING = 9354, 145, 260
  -- A word up to this long is never broken; a longer token (a path, a URL,
  -- a hash) may wrap inside its cell
  local SHORT_WORD = 20
  local floor, sum_floor, sum_weight = {}, 0, 0
  for column = 1, count do
    floor[column] = math.min((minimum[column] * PER_CHAR + PADDING) / TEXT_WIDTH,
      count == 2 and 0.6 or 0.4)
    sum_floor = sum_floor + floor[column]
    sum_weight = sum_weight + weight[column]
  end
  local share = {}
  if sum_floor >= 1 then
    -- Too many long words to fit anyway: the columns of short words get their
    -- floor, the columns of long tokens share the rest by weight
    local fixed, long_weight = 0, 0
    for column = 1, count do
      if minimum[column] <= SHORT_WORD + 1 then fixed = fixed + floor[column]
      else long_weight = long_weight + weight[column] end
    end
    -- (a column of long tokens still gets room for a dozen characters a
    -- line), and if that is more than the page, all shrink alike
    local LONG_MIN = (12 * PER_CHAR + PADDING) / TEXT_WIDTH
    local total = 0
    for column = 1, count do
      if long_weight == 0 then
        share[column] = floor[column]
      elseif minimum[column] <= SHORT_WORD + 1 then
        share[column] = floor[column]
      else
        share[column] = math.max(math.max(1 - fixed, 0) * weight[column] / long_weight, LONG_MIN)
      end
      total = total + share[column]
    end
    for column = 1, count do share[column] = share[column] / total end
  else
    -- Every column its floor; what is left goes by weight, and a column whose
    -- weighted share is under its floor keeps the floor
    local fixed, free = {}, 1
    local changed = true
    while changed do
      changed = false
      local weights = 0
      for column = 1, count do if not fixed[column] then weights = weights + weight[column] end end
      for column = 1, count do
        if not fixed[column] then
          local wanted = free * weight[column] / weights
          if wanted < floor[column] then
            fixed[column] = true
            share[column] = floor[column]
            free = free - floor[column]
            changed = true
          end
        end
      end
    end
    local weights = 0
    for column = 1, count do if not fixed[column] then weights = weights + weight[column] end end
    for column = 1, count do
      if not fixed[column] then share[column] = free * weight[column] / weights end
    end
  end
  for column = 1, count do
    tbl.colspecs[column] = { tbl.colspecs[column][1], share[column] }
  end
  return tbl
end

--- A pipe inside code in a pipe table is written `a \\| b` in the markdown, so
--- that the table does not split there; GitHub reads it as «|», Pandoc keeps
--- the backslash, and «dir /s /b \\| find» went to print as it stood
function Code(code)
  if code.text:find('\\|', 1, true) then
    code.text = code.text:gsub('\\|', '|')
    return code
  end
  return nil
end

--- "Таблиця 1 — Відповідність команд" (or "Таблиця 3.1 – …" in the НМК
--- documents, numbered by lecture) → centred caption above the table
function Para(para)
  local text = pandoc.utils.stringify(para)
  local style

  if text:match('^Таблиця%s+%d+[%.%d]*%s*[—–-]') or text:match('^Продовження таблиці') then
    style = 'TableCaption'
  elseif text:match('^Рисунок%s+%d+[%.%d]*%s*[—–-]') then
    style = 'ImageCaption'
  else
    return nil
  end

  return pandoc.Div({ para }, { ['custom-style'] = style })
end

--- Remove UI-only sections together with everything nested under them.
function Pandoc(doc)
  local blocks = {}
  local skip_from_level = nil

  for _, block in ipairs(doc.blocks) do
    if block.t == 'Header' then
      if skip_from_level and block.level <= skip_from_level then
        skip_from_level = nil
      end
      if not skip_from_level and is_skipped(block) then
        skip_from_level = block.level
      end
    end

    if not skip_from_level then
      blocks[#blocks + 1] = block
    end
  end

  doc.blocks = blocks
  return doc
end
