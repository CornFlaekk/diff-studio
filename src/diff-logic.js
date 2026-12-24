import { diffLines, diffWordsWithSpace } from 'diff';

/** Convert jsdiff line segments into unchanged regions and independently resolvable hunks. */
export function buildSections(left, right) {
  const segments = diffLines(left, right, { newlineIsToken: false });
  const sections = [];
  let pending = null;

  const flush = () => {
    if (!pending) return;
    sections.push({ type: 'hunk', left: pending.left, right: pending.right });
    pending = null;
  };

  for (const segment of segments) {
    if (segment.added || segment.removed) {
      pending ??= { left: '', right: '' };
      if (segment.removed) pending.left += segment.value;
      if (segment.added) pending.right += segment.value;
    } else {
      flush();
      sections.push({ type: 'equal', value: segment.value });
    }
  }
  flush();
  return sections;
}

/**
 * A decision is 'left', 'right', or an array with one side per changed part
 * (see buildHunkParts) when the two versions are mixed inside a single hunk.
 */
export function assemble(sections, decisions = []) {
  return sections.map((section, index) => {
    if (section.type === 'equal') return section.value;
    const decision = decisions[index];
    if (Array.isArray(decision)) return assembleParts(section.parts, decision);
    if (decision === 'left') return section.left;
    if (decision === 'right') return section.right;
    return '';
  }).join('');
}

function assembleParts(parts, sides) {
  return parts.map((part) => part.id === null ? part.left : part[sides[part.id]]).join('');
}

/** Pick one side for a single part. The rest keep their side, or take the other one if undecided. */
export function choosePart(decision, partCount, partId, side) {
  const other = side === 'left' ? 'right' : 'left';
  const sides = Array.isArray(decision) ? [...decision] : Array(partCount).fill(decision ?? other);
  sides[partId] = side;
  return sides.every((value) => value === side) ? side : sides;
}

export function unresolvedCount(sections, decisions) {
  return sections.reduce((count, section, index) =>
    count + (section.type === 'hunk' && !decisions[index] ? 1 : 0), 0);
}

const splitLines = (text) => text ? text.split(/(?<=\n)/) : [];
const wordsOf = (line) => line.match(/[\p{L}\p{N}]+/gu) ?? [];

function bagOfWords(line) {
  const counts = new Map();
  const words = wordsOf(line);
  for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  return { counts, total: words.length };
}

/** Share of words two lines have in common, from 0 to 1. */
function similarity(a, b) {
  if (!a.total || !b.total) return 0;
  let shared = 0;
  for (const [word, count] of a.counts) shared += Math.min(count, b.counts.get(word) ?? 0);
  return (2 * shared) / (a.total + b.total);
}

const SIMILAR = 0.4;
const MAX_ALIGN_CELLS = 40_000;

/** Pair each removed line with the added line it most resembles, keeping both sides in order. */
function alignLines(removed, added) {
  const pairs = [];
  const pairInOrder = (fromLeft, toLeft, fromRight, toRight) => {
    for (let i = 0, n = Math.max(toLeft - fromLeft, toRight - fromRight); i < n; i += 1) {
      pairs.push([
        fromLeft + i < toLeft ? removed[fromLeft + i] : null,
        fromRight + i < toRight ? added[fromRight + i] : null,
        false,
      ]);
    }
  };
  const n = removed.length, m = added.length;
  if (!n || !m || n * m > MAX_ALIGN_CELLS) {
    pairInOrder(0, n, 0, m);
    return pairs;
  }
  const leftBags = removed.map(bagOfWords), rightBags = added.map(bagOfWords);
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
  const scores = Array.from({ length: n }, () => new Float64Array(m));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      const score = similarity(leftBags[i], rightBags[j]);
      scores[i][j] = score;
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], score >= SIMILAR ? score + best[i + 1][j + 1] : 0);
    }
  }
  let i = 0, j = 0, fromLeft = 0, fromRight = 0;
  while (i < n && j < m) {
    if (scores[i][j] >= SIMILAR && best[i][j] === scores[i][j] + best[i + 1][j + 1]) {
      pairInOrder(fromLeft, i, fromRight, j);
      pairs.push([removed[i], added[j], true]);
      i += 1; j += 1; fromLeft = i; fromRight = j;
    } else if (best[i][j] === best[i + 1][j]) i += 1;
    else j += 1;
  }
  pairInOrder(fromLeft, n, fromRight, m);
  return pairs;
}

/** Word-level parts of a modified line. Changes separated only by spaces become one part. */
function diffLineParts(left, right) {
  const changes = diffWordsWithSpace(left, right, { maxEditLength: 1500 });
  if (!changes) return [{ changed: true, left, right }];
  const parts = [];
  changes.forEach((change, index) => {
    const last = parts.at(-1);
    if (!change.added && !change.removed) {
      const bridge = last?.changed && index < changes.length - 1 && /^[^\S\n]+$/.test(change.value);
      if (bridge) { last.left += change.value; last.right += change.value; }
      else parts.push({ changed: false, left: change.value, right: change.value });
      return;
    }
    const target = last?.changed ? last : { changed: true, left: '', right: '' };
    if (target !== last) parts.push(target);
    target[change.removed ? 'left' : 'right'] += change.value;
  });
  return parts;
}

/**
 * Align a hunk line by line. Joining the parts of one side gives back that side of the
 * hunk exactly; changed parts carry an id and can be chosen separately.
 */
export function buildHunkRows(hunk) {
  let partId = -1;
  let previous = 'none'; // 'none' | 'blank' (a blank line with its own id) | 'line' | 'words'
  return alignLines(splitLines(hunk.left), splitLines(hunk.right)).map(([left, right, similar]) => {
    const type = left === null ? 'add' : right === null ? 'delete' : 'change';
    if (similar) {
      previous = 'words';
      const parts = diffLineParts(left, right).map((part) => ({ id: part.changed ? ++partId : null, left: part.left, right: part.right }));
      return { type, left, right, parts };
    }
    // Blank lines go with the line next to them, so choosing a paragraph keeps its separation.
    const blank = !`${left ?? ''}${right ?? ''}`.trim();
    const joins = blank ? previous === 'line' || previous === 'blank' : previous === 'blank';
    if (!joins) partId += 1;
    if (!blank) previous = 'line';
    else if (!joins) previous = 'blank';
    return { type, left, right, parts: [{ id: partId, left: left ?? '', right: right ?? '' }] };
  });
}

/** Line-aligned rows with stable hunk IDs and per-side line numbers. Stores each hunk's parts on its section. */
export function rowsFromSections(sections) {
  const rows = [];
  let hunkId = 0, leftNo = 1, rightNo = 1;
  const push = (row) => rows.push({
    ...row,
    leftNo: row.left === null ? null : leftNo++,
    rightNo: row.right === null ? null : rightNo++,
  });
  for (const section of sections) {
    if (section.type === 'equal') {
      for (const line of splitLines(section.value)) push({ type: 'equal', left: line, right: line, hunkId: null });
      continue;
    }
    const hunkRows = buildHunkRows(section);
    section.parts = hunkRows.flatMap((row) => row.parts);
    section.partCount = 1 + section.parts.reduce((max, part) => Math.max(max, part.id ?? -1), -1);
    for (const row of hunkRows) push({ ...row, hunkId });
    hunkId += 1;
  }
  return rows;
}

export function buildAlignedRows(left, right) {
  return rowsFromSections(buildSections(left, right));
}

/** Group rows into hunks, visible context and folded stretches of unchanged lines. */
export function groupRows(rows, context = 3, minFold = 4) {
  const groups = [];
  for (let start = 0; start < rows.length;) {
    let end = start + 1;
    while (end < rows.length && rows[end].hunkId === rows[start].hunkId) end += 1;
    const chunk = rows.slice(start, end);
    if (chunk[0].hunkId !== null) groups.push({ type: 'hunk', hunkId: chunk[0].hunkId, rows: chunk });
    else {
      const head = start === 0 ? 0 : context;
      const tail = end === rows.length ? 0 : context;
      if (chunk.length - head - tail < minFold) groups.push({ type: 'equal', rows: chunk });
      else {
        if (head) groups.push({ type: 'equal', rows: chunk.slice(0, head) });
        groups.push({ type: 'fold', rows: chunk.slice(head, chunk.length - tail) });
        if (tail) groups.push({ type: 'equal', rows: chunk.slice(chunk.length - tail) });
      }
    }
    start = end;
  }
  return groups;
}

/** File name for the merged text, keeping the extension of the compared files. */
export function mergedFileName(leftName, rightName) {
  const match = [rightName, leftName].map((name) => /^(.+)(\.[A-Za-z0-9]{1,8})$/.exec(name ?? '')).find(Boolean);
  return match ? `${match[1]}-combinado${match[2]}` : 'texto-combinado.txt';
}

export function lineCount(text) {
  if (!text) return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}
