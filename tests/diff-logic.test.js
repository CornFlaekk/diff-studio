import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, buildAlignedRows, buildSections, choosePart, groupRows, lineCount, mergedFileName, rowsFromSections, unresolvedCount } from '../src/diff-logic.js';

test('identical text is a single unchanged section', () => {
  const sections = buildSections('one\ntwo\n', 'one\ntwo\n');
  assert.deepEqual(sections, [{ type: 'equal', value: 'one\ntwo\n' }]);
  assert.equal(assemble(sections), 'one\ntwo\n');
});

test('isolates edits and merges each selected side with equal context', () => {
  const sections = buildSections('keep\nold\nend\n', 'keep\nnew\nend\n');
  const hunkIndex = sections.findIndex((section) => section.type === 'hunk');
  assert.equal(sections[hunkIndex].left, 'old\n');
  assert.equal(sections[hunkIndex].right, 'new\n');
  assert.equal(assemble(sections, { [hunkIndex]: 'left' }), 'keep\nold\nend\n');
  assert.equal(assemble(sections, { [hunkIndex]: 'right' }), 'keep\nnew\nend\n');
});

test('represents insertions and deletions, leaving unresolved changes out', () => {
  const sections = buildSections('stay\nremove\n', 'stay\nadd\n');
  const hunks = sections.filter((section) => section.type === 'hunk');
  assert.equal(hunks.length, 1);
  assert.equal(unresolvedCount(sections, []), 1);
  assert.equal(assemble(sections, []), 'stay\n');
  assert.equal(assemble(sections, { [sections.indexOf(hunks[0])]: 'right' }), 'stay\nadd\n');
});

test('handles empty strings and final lines without a newline', () => {
  assert.deepEqual(buildSections('', 'new'), [{ type: 'hunk', left: '', right: 'new' }]);
  assert.deepEqual(buildSections('last', ''), [{ type: 'hunk', left: 'last', right: '' }]);
  assert.equal(lineCount('a\nb\n'), 2);
  assert.equal(lineCount('a\nb'), 2);
  assert.equal(lineCount(''), 0);
});


test('builds aligned split rows and independent line numbers around insertions', () => {
  const rows = buildAlignedRows('one\nold\nthree\n', 'one\nnew\nextra\nthree\n');
  assert.deepEqual(rows.map(({ type, left, right, leftNo, rightNo, hunkId }) => ({ type, left, right, leftNo, rightNo, hunkId })), [
    { type: 'equal', left: 'one\n', right: 'one\n', leftNo: 1, rightNo: 1, hunkId: null },
    { type: 'change', left: 'old\n', right: 'new\n', leftNo: 2, rightNo: 2, hunkId: 0 },
    { type: 'add', left: null, right: 'extra\n', leftNo: null, rightNo: 3, hunkId: 0 },
    { type: 'equal', left: 'three\n', right: 'three\n', leftNo: 3, rightNo: 4, hunkId: null },
  ]);
});

test('hunk parts rebuild each side exactly and can be chosen one by one', () => {
  const left = 'a\nEl modelo antiguo permite analizar todos los datos de prueba.\nb\n';
  const right = 'a\nEl modelo nuevo permite analizar muchos datos de prueba.\nb\n';
  const sections = buildSections(left, right);
  rowsFromSections(sections);
  const index = sections.findIndex((section) => section.type === 'hunk');
  const { parts } = sections[index];
  assert.equal(parts.map((part) => part.left).join(''), sections[index].left);
  assert.equal(parts.map((part) => part.right).join(''), sections[index].right);
  assert.deepEqual(parts.filter((part) => part.id !== null).map((part) => [part.left, part.right]), [['antiguo', 'nuevo'], ['todos los ', 'muchos ']]);

  const mixed = choosePart(null, 2, 0, 'right');
  assert.deepEqual(mixed, ['right', 'left']);
  assert.equal(assemble(sections, { [index]: mixed }), 'a\nEl modelo nuevo permite analizar todos los datos de prueba.\nb\n');
  assert.equal(choosePart(mixed, 2, 1, 'right'), 'right');
  assert.deepEqual(choosePart('left', 2, 1, 'right'), ['left', 'right']);
});

test('pairs a modified paragraph with its own version when another is inserted before it', () => {
  const rows = buildAlignedRows('uno dos tres cuatro cinco\n', 'texto completamente distinto\nuno dos tres cuatro seis\n');
  assert.deepEqual(rows.map(({ type, leftNo, rightNo }) => [type, leftNo, rightNo]), [['add', null, 1], ['change', 1, 2]]);
});

test('parts stay exact for varied edits, including a missing final newline', () => {
  const words = ['alfa', 'beta,', '\\cite{x}', 'gamma', 'ñandú', '  ', 'delta.'];
  let seed = 1;
  const random = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const text = () => Array.from({ length: random(8) }, () => Array.from({ length: random(9) }, () => words[random(words.length)]).join(' ')).join('\n') + (random(2) ? '\n' : '');
  for (let i = 0; i < 500; i += 1) {
    const left = text(), right = text();
    const sections = buildSections(left, right);
    rowsFromSections(sections);
    for (const side of ['left', 'right']) {
      const decisions = sections.map((section) => section.parts?.filter((part) => part.id !== null).map(() => side));
      assert.equal(assemble(sections, decisions), side === 'left' ? left : right);
    }
  }
});

test('folds long unchanged stretches and keeps context around changes', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `l${i}\n`);
  const edited = lines.with(15, 'otra\n');
  const groups = groupRows(buildAlignedRows(lines.join(''), edited.join('')));
  assert.deepEqual(groups.map(({ type, rows }) => [type, rows.length]), [['fold', 12], ['equal', 3], ['hunk', 1], ['equal', 3], ['fold', 11]]);
});

test('names the merged file after the compared one', () => {
  assert.equal(mergedFileName('v1.tex', 'memoria.v2.tex'), 'memoria.v2-combinado.tex');
  assert.equal(mergedFileName('v1.tex', 'Versión nueva'), 'v1-combinado.tex');
  assert.equal(mergedFileName('Versión original', 'Versión nueva'), 'texto-combinado.txt');
});

test('a blank line is chosen together with the paragraph it separates', () => {
  for (const right of ['a\n\nnuevo\nb\n', 'a\nnuevo\n\nb\n']) {
    const sections = buildSections('a\nb\n', right);
    rowsFromSections(sections);
    assert.equal(sections.find((section) => section.type === 'hunk').partCount, 1);
  }
});
